/**
 * The gallery storage reservation against a real Postgres: the lock and the
 * transaction every other suite mocks. Separate PrismaClients stand in for
 * separate API instances, each with its own pool. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { PhotoStorageService } from "src/photos/photo-storage.service";
import { UploadReservationRow } from "src/photos/photo-request-key";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { lockForTransaction } from "src/prisma/advisory-lock";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|storage|";
const FILE_BYTES = 1024;
const MAX_INT = 2_147_483_647;

const describeDb = describeDbSuite("photo storage");

describeDb("photo storage reservations against Postgres", () => {
  const clients = [newClient(), newClient(), newClient()];
  const [a] = clients;
  const eventIds: string[] = [];
  let uploaderId: string;
  let storageLimit: bigint;

  const reserverOn = (client: PrismaClient) =>
    new PhotoStorageService(client as never, new EventPlanService(client as never), quietLogger() as never);

  const loadEvent = (eventId: string) =>
    a.event.findUniqueOrThrow({
      where: { id: eventId },
      select: {
        id: true,
        planId: true,
        bonusStorageBytes: true,
        galleryOpensAt: true,
        galleryClosesAt: true,
        galleryClosedAt: true,
        deactivatedAt: true,
      },
    });

  const slot = (eventId: string): UploadReservationRow => {
    const id = randomUUID();
    return {
      id,
      eventId,
      addedById: uploaderId,
      s3Key: buildPhotoS3Key(eventId, id),
      contentType: "image/jpeg",
      sizeBytes: FILE_BYTES,
      status: PhotoStatus.PENDING,
    };
  };

  /** A gallery whose earlier photos leave room for exactly `roomBytes`. */
  const galleryWithRoom = async (roomBytes: bigint): Promise<string> => {
    const eventId = await createEvent(a);
    eventIds.push(eventId);
    await addMember(a, eventId, uploaderId, AccessLevel.ORGANIZER);
    let toFill = storageLimit - roomBytes;
    while (toFill > 0n) {
      const size = toFill > BigInt(MAX_INT) ? MAX_INT : Number(toFill);
      await createPhoto(a, eventId, uploaderId, { sizeBytes: size });
      toFill -= BigInt(size);
    }
    return eventId;
  };

  const bytesHeld = async (eventId: string) => {
    const { _sum } = await a.photo.aggregate({ where: { eventId }, _sum: { sizeBytes: true } });
    return BigInt(_sum.sizeBytes ?? 0);
  };

  /** Each batch on one of the API instances, all at once; the outcome of each. */
  const reserveAtOnce = async (batches: Array<{ eventId: string; rows: UploadReservationRow[] }>) => {
    const instances = clients.map(reserverOn);
    const outcomes = await Promise.allSettled(
      batches.map(async ({ eventId, rows }, index) =>
        instances[index % instances.length].reserveUploadBytes(await loadEvent(eventId), rows),
      ),
    );
    return outcomes.map((outcome) =>
      outcome.status === "fulfilled"
        ? "RESERVED"
        : outcome.reason instanceof ApiException
          ? ((outcome.reason.getResponse() as { code: string }).code ?? "UNKNOWN")
          : String(outcome.reason),
    );
  };

  const waitingForLocks = async () => {
    const [{ count }] = await clients[2].$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    return count;
  };

  const waitFor = async (isSo: () => Promise<boolean>) => {
    const until = Date.now() + 3_000;
    while (!(await isSo())) {
      if (Date.now() > until) throw new Error("It never came to that.");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  beforeAll(async () => {
    uploaderId = await createUser(a, SUB_PREFIX);
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    storageLimit = plan.storageLimitBytes as bigint;
  });

  afterAll(async () => {
    await cleanUp(a, eventIds, SUB_PREFIX);
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  it("admits exactly the concurrent batches that fit one gallery's storage, and the rest get 403", async () => {
    // Room for twenty one-file batches; thirty arrive at once, on three API instances.
    const eventId = await galleryWithRoom(20n * BigInt(FILE_BYTES));
    const batches = Array.from({ length: 30 }, () => ({ eventId, rows: [slot(eventId)] }));

    const outcomes = await reserveAtOnce(batches);

    expect(outcomes.filter((outcome) => outcome === "RESERVED")).toHaveLength(20);
    expect(outcomes.filter((outcome) => outcome === "EVENT_STORAGE_LIMIT_REACHED")).toHaveLength(10);
    expect(await bytesHeld(eventId)).toBe(storageLimit);
    expect(await a.photo.count({ where: { eventId, status: PhotoStatus.PENDING } })).toBe(20);
  });

  it("refuses nobody when a whole party adds photos to one event at the same moment", async () => {
    // As many as the free plan lets in.
    const eventId = await galleryWithRoom(storageLimit);
    const batches = Array.from({ length: 30 }, () => ({ eventId, rows: [slot(eventId), slot(eventId)] }));

    expect(await reserveAtOnce(batches)).toEqual(Array(30).fill("RESERVED"));
    expect(await bytesHeld(eventId)).toBe(BigInt(60 * FILE_BYTES));
  });

  it("keeps other events going while thirty batches wait for one gallery", async () => {
    const [busy, other] = [await galleryWithRoom(storageLimit), await galleryWithRoom(storageLimit)];
    const [busyEvent, otherEvent] = [await loadEvent(busy), await loadEvent(other)];
    const storage = reserverOn(a);
    let release = () => {};
    let holder: Promise<void> = Promise.resolve();
    await new Promise<void>((locked) => {
      holder = clients[1].$transaction(async (tx) => {
        await lockForTransaction(tx, `event-plan:storage:${busy}`);
        const released = new Promise<void>((resolve) => (release = resolve));
        locked();
        await released;
      });
    });
    const waiting = Promise.all(
      Array.from({ length: 30 }, () => outcomeOf(storage.reserveUploadBytes(busyEvent, [slot(busy)]))),
    );
    try {
      await waitFor(async () => (await waitingForLocks()) === 1);

      // The API has ten connections. Were each of the thirty to hold one, these would get none.
      await Promise.all(Array.from({ length: 9 }, () => a.$queryRaw`SELECT pg_sleep(0.05)::text`));
      expect(await outcomeOf(storage.reserveUploadBytes(otherEvent, [slot(other)]))).toBe("succeeded");
      expect(await bytesHeld(busy)).toBe(0n);
    } finally {
      release();
    }

    await holder;
    expect(await waiting).toEqual(Array(30).fill("succeeded"));
  });

  it("lets concurrent in-quota batches for different galleries all succeed without a 409", async () => {
    // Four galleries, each with room for its own batch; the batches don't compete.
    const galleries = await Promise.all(Array.from({ length: 4 }, () => galleryWithRoom(4n * BigInt(FILE_BYTES))));
    const batches = galleries.map((eventId) => ({ eventId, rows: [slot(eventId), slot(eventId)] }));

    const outcomes = await reserveAtOnce(batches);

    expect(outcomes).toEqual(["RESERVED", "RESERVED", "RESERVED", "RESERVED"]);
    for (const eventId of galleries) {
      expect(await a.photo.count({ where: { eventId, status: PhotoStatus.PENDING } })).toBe(2);
    }
  });

  it("answers 404 to an upload into an event that was deleted first", async () => {
    const eventId = await createEvent(a);
    eventIds.push(eventId);
    await addMember(a, eventId, uploaderId, AccessLevel.PARTICIPANT);
    const prisma = changedAfter(a, "Event", "findUnique", () => a.event.delete({ where: { id: eventId } }));
    const photos = new PhotosService(
      prisma as never,
      new AbilityFactory(prisma as never),
      {} as never,
      reserverOn(a),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      quietLogger() as never,
    );

    const files = [{ contentType: "image/jpeg" as const, sizeBytes: FILE_BYTES }];
    expect(await outcomeOf(photos.createUploadSlots(eventId, uploaderId, files))).toBeInstanceOf(NotFoundException);
  });
});
