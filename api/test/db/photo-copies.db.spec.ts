/**
 * Confirm's refusal of a second copy of a photo, against a real Postgres: the
 * advisory lock and the READY lookup every other suite mocks. Two confirms of
 * the same bytes by the same person, at the same time, must leave one photo.
 * Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 is a
 * stub: each original hashes to whatever the test says.
 */
import { createHash, randomUUID } from "crypto";
import {
  AccessLevel,
  PhotoStatus,
  Prisma,
  PrismaClient,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";
import {
  changedAfter,
  createEvent,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|copies|";

const describeDb = describeDbSuite("photo copies");

/** Stands in for S3: every object is there as declared, and hashing takes a moment so confirms overlap. */
const fakeS3 = (hashOf: (key: string) => string, delayMs = 50) => ({
  headObject: jest.fn(() => Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 })),
  sha256OfObject: jest.fn(async (key: string) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return hashOf(key);
  }),
  deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
});

/**
 * The client with a pause before each READY flip, so two confirms that both
 * looked for copies before either flipped would both flip: what the lock
 * prevents.
 */
const slowFlips = (client: PrismaClient) =>
  client.$extends({
    query: {
      photo: {
        async updateMany({ args, query }) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          return query(args);
        },
      },
    },
  });

const serviceOn = (client: PrismaClient, s3: ReturnType<typeof fakeS3>) =>
  new PhotosService(
    slowFlips(client) as never,
    new AbilityFactory(client as never),
    s3 as never,
    {} as never,
    new PhotoVisibilityService(client as never),
    { discardImages: jest.fn() } as never,
    {
      findRemovedImages: jest.fn(() => Promise.resolve(new Map())),
      removeCopies: jest.fn(() => Promise.resolve([])),
    } as never,
    {} as never,
    quietLogger() as never,
  );

describeDb("photo copies against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const sameBytes = "c0".repeat(32);
  const ownBytes = (key: string) => createHash("sha256").update(key).digest("hex");
  // Set before anything is created, so a failed setup can never leave the cleanup without a filter.
  const eventId = randomUUID();
  const eventIds: string[] = [eventId];
  let userId: string;
  let otherUserId: string;

  const createMember = async (eventIdForAccess: string) => {
    const id = randomUUID();
    await a.user.create({
      data: {
        id,
        providerSub: `${SUB_PREFIX}${id}`,
        details: { create: { username: `copies${id.slice(0, 8)}`, name: "Copies" } },
      },
    });
    await a.eventAccess.create({
      data: { userId: id, eventId: eventIdForAccess, accessLevel: AccessLevel.PARTICIPANT },
    });
    return id;
  };

  const pendingPhoto = async (addedById: string, inEvent: string = eventId) => {
    const id = randomUUID();
    await a.photo.create({
      data: {
        id,
        eventId: inEvent,
        addedById,
        s3Key: buildPhotoS3Key(inEvent, id),
        contentType: "image/jpeg",
        sizeBytes: 1024,
        status: PhotoStatus.PENDING,
      },
    });
    return id;
  };

  const rows = (ids: string[]) =>
    a.photo.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, sha256: true } });

  beforeAll(async () => {
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    await a.event.create({
      data: {
        id: eventId,
        title: "Copies",
        date: new Date(),
        invitationUrl: `dbtest-copies-${eventId}`,
        planId: plan.id,
        timezone: "UTC",
        galleryOpensAt: new Date(),
      },
    });
    userId = await createMember(eventId);
    otherUserId = await createMember(eventId);
  });

  afterAll(async () => {
    await a.event.deleteMany({ where: { id: { in: eventIds } } });
    await a.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  afterEach(async () => {
    await a.report.deleteMany({ where: { eventId } });
    await a.photo.deleteMany({ where: { eventId } });
  });

  it("lets the event be deleted while a confirm is about to make its photos ready", async () => {
    const doomed = await createEvent(a);
    eventIds.push(doomed);
    await a.eventAccess.create({ data: { userId, eventId: doomed, accessLevel: AccessLevel.PARTICIPANT } });
    const photoId = await pendingPhoto(userId, doomed);
    let confirmed: ReturnType<PhotosService["confirmUploads"]> = Promise.resolve([]);

    await a.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${doomed}::uuid FOR UPDATE`;
      confirmed = serviceOn(b, fakeS3(ownBytes)).confirmUploads(doomed, userId, [photoId]);
      await untilOneWaits(a);
      await tx.event.delete({ where: { id: doomed } });
    });

    expect(await confirmed).toEqual([{ photoId, status: "NOT_FOUND" }]);
  });

  it("holds no photo that a job removing many comes to later", async () => {
    const ids = (await Promise.all(Array.from({ length: 8 }, () => pendingPhoto(userId)))).sort();
    /** Takes the photos for a write, and fails when another request has one. */
    const take = (tx: Prisma.TransactionClient, some: string[]) =>
      tx.$queryRaw`SELECT 1 FROM "Photo" WHERE "id" = ANY (${some}::uuid[]) FOR UPDATE NOWAIT`;
    let job: Promise<unknown> = Promise.resolve();
    const interrupted = changedAfter(b, "Photo", "findMany", async () => {
      await new Promise<void>((begun, failed) => {
        job = a.$transaction(
          async (tx) => {
            await take(tx, ids.slice(0, 1));
            begun();
            await untilOneWaits(a);
            await take(tx, ids);
          },
          { timeout: 15_000 },
        );
        job.catch(failed);
      });
    });

    const confirm = serviceOn(interrupted as PrismaClient, fakeS3(ownBytes)).confirmUploads(
      eventId,
      userId,
      [...ids].reverse(),
    );

    expect(await outcomeOf(confirm)).toBe("succeeded");
    expect(await outcomeOf(job)).toBe("succeeded");
  });

  it("leaves one photo when two confirms of the same bytes run at once", async () => {
    const [first, second] = [await pendingPhoto(userId), await pendingPhoto(userId)];
    const s3 = fakeS3(() => sameBytes);

    const [left, right] = await Promise.all([
      serviceOn(a, s3).confirmUploads(eventId, userId, [first]),
      serviceOn(b, s3).confirmUploads(eventId, userId, [second]),
    ]);

    const verdicts = [...left, ...right];
    const kept = verdicts.find((result) => result.status === "READY");
    const copy = verdicts.find((result) => result.status === "DUPLICATE");
    expect(kept).toBeDefined();
    expect(copy?.existingPhotoId).toBe(kept?.photoId);
    // The copy's row is gone, and its slot with it; the kept one is READY with its hash.
    expect(await rows([first, second])).toEqual([{ id: kept?.photoId, status: "READY", sha256: sameBytes }]);
    expect(s3.deleteObjects).toHaveBeenCalledTimes(1);
    expect(s3.deleteObjects.mock.calls[0][0][0]).toBe(buildPhotoS3Key(eventId, copy?.photoId as string));
  });

  it("never discards a photo that a concurrent confirm of an overlapping request made READY", async () => {
    const [first, second] = [await pendingPhoto(userId), await pendingPhoto(userId)];
    const s3 = fakeS3(() => sameBytes);

    await Promise.all([
      serviceOn(a, s3).confirmUploads(eventId, userId, [second]),
      serviceOn(b, s3).confirmUploads(eventId, userId, [first, second]),
      serviceOn(a, s3).confirmUploads(eventId, userId, [first]),
    ]);

    const left = await rows([first, second]);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ status: "READY", sha256: sameBytes });
    // Only the discarded copy's object was deleted, never the one in the event.
    const deletedOriginals = s3.deleteObjects.mock.calls.map(([keys]) => keys[0]);
    expect(deletedOriginals).not.toContain(buildPhotoS3Key(eventId, left[0].id));
  });

  it("keeps a photo confirmed twice at once", async () => {
    const photoId = await pendingPhoto(userId);
    const s3 = fakeS3(() => sameBytes);

    const [left, right] = await Promise.all([
      serviceOn(a, s3).confirmUploads(eventId, userId, [photoId]),
      serviceOn(b, s3).confirmUploads(eventId, userId, [photoId]),
    ]);

    expect([...left, ...right]).toEqual([
      { photoId, status: "READY" },
      { photoId, status: "READY" },
    ]);
    expect(await rows([photoId])).toEqual([{ id: photoId, status: "READY", sha256: sameBytes }]);
    expect(s3.deleteObjects).not.toHaveBeenCalled();
  });

  it("never deletes the file of a photo a concurrent confirm made READY without a hash", async () => {
    // An older photo with these bytes is in the event already.
    const older = await pendingPhoto(userId);
    await serviceOn(
      a,
      fakeS3(() => sameBytes),
    ).confirmUploads(eventId, userId, [older]);
    const photoId = await pendingPhoto(userId);
    // One confirm can't hash the photo, the other can, and both run at once.
    const unhashed = fakeS3(() => sameBytes);
    unhashed.sha256OfObject.mockRejectedValue(new Error("timeout"));
    const hashed = fakeS3(() => sameBytes, 150);

    await Promise.all([
      serviceOn(a, unhashed).confirmUploads(eventId, userId, [photoId]),
      serviceOn(b, hashed).confirmUploads(eventId, userId, [photoId]),
    ]);

    // Whichever wrote first, a row that is still there kept its object.
    const [row] = await rows([photoId]);
    const deleted = [...unhashed.deleteObjects.mock.calls, ...hashed.deleteObjects.mock.calls].map(([keys]) => keys[0]);
    if (row) expect(deleted).not.toContain(buildPhotoS3Key(eventId, photoId));
    else expect(deleted).toContain(buildPhotoS3Key(eventId, photoId));
  });

  it("keeps the second of two identical files when the first one's slot was cancelled while they were verified", async () => {
    const [first, second] = [await pendingPhoto(userId), await pendingPhoto(userId)];
    const s3 = fakeS3(() => sameBytes, 150);

    const confirming = serviceOn(a, s3).confirmUploads(eventId, userId, [first, second]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await b.photo.delete({ where: { id: first } });

    expect(await confirming).toEqual([
      { photoId: first, status: "NOT_FOUND" },
      { photoId: second, status: "READY" },
    ]);
    expect(await rows([first, second])).toEqual([{ id: second, status: "READY", sha256: sameBytes }]);
    expect(s3.deleteObjects).not.toHaveBeenCalled();
  });

  it("doesn't name the photo kept while a member's nudity report hides it from its uploader", async () => {
    const s3 = fakeS3(() => sameBytes);
    const kept = await pendingPhoto(userId);
    await serviceOn(a, s3).confirmUploads(eventId, userId, [kept]);
    const report = await a.report.create({
      data: {
        eventId,
        eventTitle: "Copies",
        reporterId: otherUserId,
        targetType: ReportTargetType.PHOTO,
        photoId: kept,
        reportedUserId: userId,
        reason: ReportReason.NUDITY_OR_SEXUAL,
      },
    });

    const whileHidden = await pendingPhoto(userId);
    expect(await serviceOn(a, s3).confirmUploads(eventId, userId, [whileHidden])).toEqual([
      { photoId: whileHidden, status: "DUPLICATE" },
    ]);

    // Once the report is gone the photo is back, and named again.
    await a.report.delete({ where: { id: report.id } });
    const afterwards = await pendingPhoto(userId);
    expect(await serviceOn(a, s3).confirmUploads(eventId, userId, [afterwards])).toEqual([
      { photoId: afterwards, status: "DUPLICATE", existingPhotoId: kept },
    ]);
    expect(await rows([kept, whileHidden, afterwards])).toEqual([{ id: kept, status: "READY", sha256: sameBytes }]);
  });

  it("lets another member add the same bytes", async () => {
    const mine = await pendingPhoto(userId);
    const theirs = await pendingPhoto(otherUserId);
    const s3 = fakeS3(() => sameBytes);

    await serviceOn(a, s3).confirmUploads(eventId, userId, [mine]);
    const results = await serviceOn(b, s3).confirmUploads(eventId, otherUserId, [theirs]);

    expect(results).toEqual([{ photoId: theirs, status: "READY" }]);
    expect(await rows([mine, theirs])).toHaveLength(2);
  });

  it("lets the same bytes back on after the photo was deleted", async () => {
    const before = await pendingPhoto(userId);
    const s3 = fakeS3(() => sameBytes);
    await serviceOn(a, s3).confirmUploads(eventId, userId, [before]);
    await a.photo.delete({ where: { id: before } });

    const again = await pendingPhoto(userId);
    const results = await serviceOn(a, s3).confirmUploads(eventId, userId, [again]);

    expect(results).toEqual([{ photoId: again, status: "READY" }]);
  });

  it("doesn't count a READY photo without a hash", async () => {
    const unhashed = await pendingPhoto(userId);
    await a.photo.update({ where: { id: unhashed }, data: { status: PhotoStatus.READY } });
    const photoId = await pendingPhoto(userId);

    const results = await serviceOn(
      a,
      fakeS3(() => sameBytes),
    ).confirmUploads(eventId, userId, [photoId]);

    expect(results).toEqual([{ photoId, status: "READY" }]);
  });
});
