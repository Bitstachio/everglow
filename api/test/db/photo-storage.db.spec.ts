/**
 * The gallery storage reservation against a real Postgres: the Serializable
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
import { UploadReservationRow } from "src/photos/photo-upload-request";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";
import { EventPlanService } from "src/plans/event-plan.service";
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

  /** Each batch on its own client, all at once; the outcome of each. */
  const reserveAtOnce = async (batches: Array<{ eventId: string; rows: UploadReservationRow[] }>) => {
    const outcomes = await Promise.allSettled(
      batches.map(async ({ eventId, rows }, index) =>
        reserverOn(clients[index % clients.length]).reserveUploadBytes(await loadEvent(eventId), rows),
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

  beforeAll(async () => {
    uploaderId = await createUser(a, SUB_PREFIX);
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    storageLimit = plan.storageLimitBytes as bigint;
  });

  afterAll(async () => {
    await cleanUp(a, eventIds, SUB_PREFIX);
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  it("admits only the concurrent batches that fit one gallery's storage, and the rest get 403 or 409", async () => {
    // Room for three one-file batches; six arrive at once.
    const eventId = await galleryWithRoom(3n * BigInt(FILE_BYTES));
    const batches = Array.from({ length: 6 }, () => ({ eventId, rows: [slot(eventId)] }));

    const outcomes = await reserveAtOnce(batches);

    expect(outcomes.filter((outcome) => outcome === "RESERVED")).toHaveLength(3);
    for (const outcome of outcomes.filter((each) => each !== "RESERVED")) {
      expect(["EVENT_STORAGE_LIMIT_REACHED", "STORAGE_RESERVATION_CONFLICT"]).toContain(outcome);
    }
    expect(await bytesHeld(eventId)).toBe(storageLimit);
    expect(await a.photo.count({ where: { eventId, status: PhotoStatus.PENDING } })).toBe(3);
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
      quietLogger() as never,
    );

    const files = [{ contentType: "image/jpeg" as const, sizeBytes: FILE_BYTES }];
    expect(await outcomeOf(photos.createUploadSlots(eventId, uploaderId, files))).toBeInstanceOf(NotFoundException);
  });
});
