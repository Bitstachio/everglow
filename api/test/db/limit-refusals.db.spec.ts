/**
 * Counting refused plan limits against a real Postgres: every refusal is
 * thrown in a transaction that rolls back, and its count must stay. Separate
 * PrismaClients stand in for separate API instances. Runs in CI; opt-in
 * locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, PlanLimit, PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { reportingDay } from "src/common/utils/reporting-day";
import { EventsService } from "src/events/events.service";
import { PhotoStorageService } from "src/photos/photo-storage.service";
import { UploadReservationRow } from "src/photos/photo-upload-request";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  dbUrl,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|refusals|";
const FILE_BYTES = 1024;
const MAX_INT = 2_147_483_647;

describeDbSuite("limit refusals")("counting refused limits against Postgres", () => {
  const clients = [newClient(), newClient(), newClient()];
  const [a, b] = clients;
  const eventIds: string[] = [];
  let userId: string;
  let storageLimit: bigint;
  let memberLimit: number;

  const plansOn = (client: PrismaClient) => new EventPlanService(client as never);
  const storageOn = (prisma: unknown, logger = quietLogger()) =>
    new PhotoStorageService(prisma as never, plansOn(a), logger as never);
  const eventsOn = (client: PrismaClient) =>
    new EventsService(
      client as never,
      new AbilityFactory(client as never),
      { purgeObjects: jest.fn(() => Promise.resolve()) } as never,
      { getDownloadUrl: jest.fn(() => Promise.resolve(null)) } as never,
      plansOn(client),
      { countVisibleByUploader: jest.fn(() => Promise.resolve(new Map())) } as never,
      { kick: jest.fn() } as never,
      quietLogger() as never,
    );

  const newEvent = async () => {
    const eventId = await createEvent(a);
    eventIds.push(eventId);
    return eventId;
  };

  const slot = (eventId: string): UploadReservationRow => {
    const id = randomUUID();
    return {
      id,
      eventId,
      addedById: userId,
      s3Key: buildPhotoS3Key(eventId, id),
      contentType: "image/jpeg",
      sizeBytes: FILE_BYTES,
      status: PhotoStatus.PENDING,
    };
  };

  /** A gallery whose photos leave room for exactly `roomBytes`. */
  const galleryWithRoom = async (roomBytes: bigint) => {
    const eventId = await newEvent();
    let toFill = storageLimit - roomBytes;
    while (toFill > 0n) {
      const size = toFill > BigInt(MAX_INT) ? MAX_INT : Number(toFill);
      await createPhoto(a, eventId, userId, { sizeBytes: size });
      toFill -= BigInt(size);
    }
    return a.event.findUniqueOrThrow({ where: { id: eventId } });
  };

  const today = () => new Date(`${reportingDay()}T00:00:00.000Z`);
  const refusalsOf = async (eventId: string) => {
    await backgroundWorkDone();
    return a.limitRefusalDay.findMany({ where: { eventId }, select: { day: true, limit: true, count: true } });
  };
  const accountRefusals = async () => {
    await backgroundWorkDone();
    const rows = await a.limitRefusalDay.findMany({ where: { limit: PlanLimit.ACTIVE_EVENTS, day: today() } });
    expect(rows.length).toBeLessThanOrEqual(1);
    return rows[0]?.count ?? 0;
  };

  beforeAll(async () => {
    userId = await createUser(a, SUB_PREFIX);
    await a.user.update({ where: { id: userId }, data: { termsAcceptedAt: new Date() } });
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    storageLimit = plan.storageLimitBytes as bigint;
    memberLimit = plan.memberLimit as number;
  });

  afterAll(async () => {
    await backgroundWorkDone();
    await a.limitRefusalDay.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(a, eventIds, SUB_PREFIX);
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  it("keeps the count of a refusal whose Serializable transaction rolled back, on the connection it gave back", async () => {
    const event = await galleryWithRoom(0n);
    // The count has to do with the one connection the refused transaction used.
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl as string, max: 1 }) });
    const logger = quietLogger();

    await expect(outcomeOf(storageOn(single, logger).reserveUploadBytes(event, [slot(event.id)]))).resolves.toBe(
      "EVENT_STORAGE_LIMIT_REACHED",
    );

    expect(await refusalsOf(event.id)).toEqual([{ day: today(), limit: PlanLimit.EVENT_STORAGE, count: 1 }]);
    expect(await a.photo.count({ where: { eventId: event.id, status: PhotoStatus.PENDING } })).toBe(0);
    expect(logger.error).not.toHaveBeenCalled();
    await single.$disconnect();
  });

  it("counts once when the refused attempt came after one that lost a conflict", async () => {
    const event = await galleryWithRoom(BigInt(FILE_BYTES));
    const logger = quietLogger();
    // Another upload takes the last room between this one's first look and its insert.
    const raced = changedAfter(a, "Photo", "aggregate", () => storageOn(b).reserveUploadBytes(event, [slot(event.id)]));

    await expect(outcomeOf(storageOn(raced, logger).reserveUploadBytes(event, [slot(event.id)]))).resolves.toBe(
      "EVENT_STORAGE_LIMIT_REACHED",
    );

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "photo.storage.reservation_conflict", attempt: 1 }),
      expect.any(String),
    );
    expect(await refusalsOf(event.id)).toEqual([{ day: today(), limit: PlanLimit.EVENT_STORAGE, count: 1 }]);
  });

  it("loses none of many refusals at once on three instances, and keeps events apart", async () => {
    const often = await galleryWithRoom(0n);
    const once = await galleryWithRoom(0n);

    const outcomes = await Promise.all([
      ...Array.from({ length: 24 }, (_, index) =>
        outcomeOf(storageOn(clients[index % clients.length]).reserveUploadBytes(often, [slot(often.id)])),
      ),
      outcomeOf(storageOn(b).reserveUploadBytes(once, [slot(once.id)])),
    ]);

    expect(new Set(outcomes)).toEqual(new Set(["EVENT_STORAGE_LIMIT_REACHED"]));
    expect(await refusalsOf(often.id)).toEqual([{ day: today(), limit: PlanLimit.EVENT_STORAGE, count: 24 }]);
    expect(await refusalsOf(once.id)).toEqual([{ day: today(), limit: PlanLimit.EVENT_STORAGE, count: 1 }]);
  });

  it("counts a refused join but not an invite that only shows the event as full, and outlives the event", async () => {
    const eventId = await newEvent();
    const token = `dbtest-refusals-${eventId}`;
    await a.eventInvite.create({ data: { eventId, token, accessLevel: AccessLevel.PARTICIPANT } });
    const members = await Promise.all(Array.from({ length: memberLimit }, () => createUser(a, SUB_PREFIX)));
    await addMember(a, eventId, members[0], AccessLevel.ORGANIZER);
    await a.eventAccess.createMany({
      data: members.slice(1).map((id) => ({ eventId, userId: id, accessLevel: AccessLevel.PARTICIPANT })),
    });

    await expect(eventsOn(a).previewInvite(userId, token)).resolves.toMatchObject({
      state: "EVENT_MEMBER_LIMIT_REACHED",
    });
    expect(await refusalsOf(eventId)).toEqual([]);

    await expect(outcomeOf(eventsOn(a).joinByInvitationUrl(userId, token))).resolves.toBe("EVENT_MEMBER_LIMIT_REACHED");
    const counted = [{ day: today(), limit: PlanLimit.EVENT_MEMBERS, count: 1 }];
    expect(await refusalsOf(eventId)).toEqual(counted);

    await a.event.delete({ where: { id: eventId } });
    expect(await refusalsOf(eventId)).toEqual(counted);
  });

  it("keeps one row a day for the active-event limit, with no event, however many hit it at once", async () => {
    const before = await accountRefusals();
    for (let active = 0; active < 2; active++) eventIds.push(await createEvent(a, { creatorId: userId }));
    const create = { title: "Third", date: new Date().toISOString().slice(0, 10), timezone: "UTC" };

    const outcomes = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        outcomeOf(eventsOn(clients[index % clients.length]).create(userId, create)),
      ),
    );

    expect(new Set(outcomes)).toEqual(new Set(["ACTIVE_EVENT_LIMIT_REACHED"]));
    expect(await accountRefusals()).toBe(before + 6);
  });

  it("refuses rows that mix the two kinds of limit up", async () => {
    const day = today();
    await expect(a.limitRefusalDay.create({ data: { day, limit: "EVENT_MEMBERS", count: 1 } })).rejects.toThrow();
    await expect(
      a.limitRefusalDay.create({ data: { day, limit: "ACTIVE_EVENTS", eventId: randomUUID(), count: 1 } }),
    ).rejects.toThrow();
  });
});
