import { randomUUID } from "node:crypto";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { ApiException } from "src/common/errors/api.exception";
import { hashRequestDetails } from "src/common/request-keys/request-keys";
import { Test, TestingModule } from "@nestjs/testing";
import { Photo, PhotoStatus, Plan, Prisma, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { EventPlanService } from "src/plans/event-plan.service";
import { PrismaService } from "src/prisma/prisma.service";
import { buildPhotoS3Key, STORAGE_RESERVATION_MAX_WAIT_MS, UPLOAD_URL_TTL_SECONDS } from "./photos.constants";
import { PhotoStorageService } from "./photo-storage.service";
import { photoRow, UploadReservationRow } from "./photo-request-key";

describe("PhotoStorageService", () => {
  let service: PhotoStorageService;
  let prisma: DeepMockProxy<PrismaClient>;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock; debug: jest.Mock };

  const userId = "11111111-1111-1111-1111-111111111111";
  /** The free plan's current version, as the migrations seed it. */
  const freePlan: Plan = {
    id: "f0000000-0000-4000-8000-000000000001",
    code: "FREE",
    version: 2,
    memberLimit: 30,
    storageLimitBytes: 3n * 1024n ** 3n,
    galleryWindowDays: 30,
    galleryWindowOptions: [3, 7, 14, 30],
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
  };
  const eventId = "66666666-6666-6666-6666-666666666666";

  const buildRow = (sizeBytes: number, requestKey?: string): UploadReservationRow => {
    const id = randomUUID();
    return {
      id,
      eventId,
      addedById: userId,
      s3Key: buildPhotoS3Key(eventId, id),
      contentType: "image/jpeg",
      sizeBytes,
      status: PhotoStatus.PENDING,
      ...(requestKey && { requestKey }),
    };
  };

  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Refused by Prisma", { code, clientVersion: "7.8.0" });

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PhotoStorageService,
        EventPlanService,
        { provide: PrismaService, useValue: prisma },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(PhotoStorageService);
  });

  describe("reserveUploadBytes", () => {
    // The transaction client is a distinct mock so the tests can prove that
    // both the usage query and the insert go through it, not the root client.
    let tx: DeepMockProxy<Prisma.TransactionClient>;

    const event = {
      id: eventId,
      planId: freePlan.id,
      bonusStorageBytes: 0n,
      galleryOpensAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      galleryClosesAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      galleryClosedAt: null,
      deactivatedAt: null,
    };
    const galleryUsageQuery = {
      where: { eventId, status: { in: [PhotoStatus.PENDING, PhotoStatus.READY] } },
      _sum: { sizeBytes: true },
    };
    /** The storage the gallery already uses. */
    const held = (bytes: number | bigint | null) =>
      ({ _sum: { sizeBytes: bytes === null ? null : Number(bytes) } }) as never;
    const maxGalleryBytes = freePlan.storageLimitBytes;

    beforeEach(() => {
      tx = mockDeep<Prisma.TransactionClient>();
      tx.plan.findUnique.mockResolvedValue(freePlan);
      prisma.$transaction.mockImplementation(async (fn) => fn(tx));
    });

    it("takes the gallery's lock, then checks the gallery and inserts the rows, in one transaction", async () => {
      tx.photo.aggregate.mockResolvedValue(held(100));
      tx.photo.createMany.mockResolvedValue({ count: 2 });
      const rows = [buildRow(1024), buildRow(2048)];

      await expect(service.reserveUploadBytes(event, rows)).resolves.toEqual(
        rows.map((row) => ({ ...row, urlSecondsLeft: UPLOAD_URL_TTL_SECONDS })),
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.$executeRaw.mock.calls).toEqual([[expect.anything(), `event-plan:storage:${eventId}`]]);
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.photo.aggregate.mock.invocationCallOrder[0]);
      expect(tx.photo.aggregate).toHaveBeenCalledWith(galleryUsageQuery);
      expect(tx.photo.createMany).toHaveBeenCalledWith({ data: rows });
      expect(tx.photo.aggregate.mock.invocationCallOrder[0]).toBeLessThan(
        tx.photo.createMany.mock.invocationCallOrder[0],
      );
      expect(prisma.photo.aggregate).not.toHaveBeenCalled();
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
      // The uploader's own quota is no longer read.
      expect(tx.user.findUnique).not.toHaveBeenCalled();
    });

    it("fills the gallery exactly up to its storage, however many photos that is", async () => {
      tx.photo.aggregate.mockResolvedValue(held(maxGalleryBytes! - 300n));
      tx.photo.createMany.mockResolvedValue({ count: 2 });

      await expect(service.reserveUploadBytes(event, [buildRow(100), buildRow(200)])).resolves.toHaveLength(2);
    });

    it("refuses a batch that would pass the gallery's storage, with 403, inserting nothing", async () => {
      tx.photo.aggregate.mockResolvedValue(held(maxGalleryBytes! - 100n));

      const reservation = service.reserveUploadBytes(event, [buildRow(50), buildRow(51)]);

      await expect(reservation).rejects.toBeInstanceOf(ApiException);
      await expect(reservation).rejects.toMatchObject({ response: { code: "EVENT_STORAGE_LIMIT_REACHED" } });
      expect(tx.photo.createMany).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
      // Counted once, outside the transaction that rolled back.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$executeRaw.mock.calls[0]).toEqual(expect.arrayContaining(["EVENT_STORAGE", eventId]));
      expect(tx.$executeRaw.mock.calls.flat()).not.toContain("EVENT_STORAGE");
    });

    it("counts storage given to this event on top of its plan", async () => {
      const withBonus = { ...event, bonusStorageBytes: 5n * 1024n ** 3n };
      tx.photo.aggregate.mockResolvedValue(held(maxGalleryBytes! + 1n));
      tx.photo.createMany.mockResolvedValue({ count: 1 });

      await expect(service.reserveUploadBytes(withBonus, [buildRow(1024)])).resolves.toHaveLength(1);
    });

    it("never refuses a gallery whose plan has no storage limit", async () => {
      tx.plan.findUnique.mockResolvedValue({ ...freePlan, storageLimitBytes: null });
      tx.photo.createMany.mockResolvedValue({ count: 1 });

      await expect(service.reserveUploadBytes(event, [buildRow(1)])).resolves.toHaveLength(1);
      expect(tx.photo.aggregate).not.toHaveBeenCalled();
    });

    it("treats an empty gallery (a null byte sum) as zero", async () => {
      tx.photo.aggregate.mockResolvedValue(held(null));
      tx.photo.createMany.mockResolvedValue({ count: 1 });

      await expect(service.reserveUploadBytes(event, [buildRow(1)])).resolves.toHaveLength(1);
    });

    it("refuses a closed gallery before opening a transaction", async () => {
      const closed = { ...event, galleryClosesAt: new Date(Date.now() - 1000) };

      await expect(service.reserveUploadBytes(closed, [buildRow(1)])).rejects.toMatchObject({
        response: { code: "EVENT_GALLERY_CLOSED" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses an upcoming gallery, which opens on the event's date, before opening a transaction", async () => {
      const upcoming = { ...event, galleryOpensAt: new Date(Date.now() + 1000) };

      await expect(service.reserveUploadBytes(upcoming, [buildRow(1)])).rejects.toMatchObject({
        response: { code: "EVENT_GALLERY_NOT_OPEN" },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("answers 409 when its turn takes too long to come", async () => {
      prisma.$transaction.mockRejectedValue(prismaError("P2028"));

      const reservation = service.reserveUploadBytes(event, [buildRow(1024)]);

      await expect(reservation).rejects.toBeInstanceOf(ApiException);
      await expect(reservation).rejects.toMatchObject({
        response: {
          code: "STORAGE_RESERVATION_CONFLICT",
          message: resolveApiErrorMessage("STORAGE_RESERVATION_CONFLICT"),
        },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { event: "photo.storage.reservation_conflict", eventId },
        expect.any(String),
      );
    });

    it("answers 409 without asking the database when the ones before it took too long", async () => {
      tx.photo.aggregate.mockResolvedValue(held(0));
      let release = () => {};
      prisma.$transaction.mockImplementationOnce(async (fn) => {
        await new Promise<void>((resolve) => (release = resolve));
        return fn(tx);
      });
      const first = service.reserveUploadBytes(event, [buildRow(1024)]);
      const second = service.reserveUploadBytes(event, [buildRow(1024)]);
      const refused = expect(second).rejects.toMatchObject({ response: { code: "STORAGE_RESERVATION_CONFLICT" } });
      await new Promise(setImmediate);

      const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + STORAGE_RESERVATION_MAX_WAIT_MS);
      release();
      await expect(first).resolves.toHaveLength(1);
      await refused;
      now.mockRestore();

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it("waits for a connection only as long as its turn left of the 8 seconds", async () => {
      tx.photo.aggregate.mockResolvedValue(held(0));
      const start = Date.now();
      const now = jest.spyOn(Date, "now").mockReturnValue(start);
      prisma.$transaction.mockImplementationOnce(async (fn) => {
        now.mockReturnValue(start + 3_000);
        return fn(tx);
      });

      await Promise.all([1, 2].map(() => service.reserveUploadBytes(event, [buildRow(1024)])));
      now.mockRestore();

      expect(prisma.$transaction.mock.calls.map(([, options]) => options)).toEqual([
        { maxWait: STORAGE_RESERVATION_MAX_WAIT_MS },
        { maxWait: STORAGE_RESERVATION_MAX_WAIT_MS - 3_000 },
      ]);
    });

    it("tries once more after a deadlock, and no more than that", async () => {
      tx.photo.aggregate.mockResolvedValue(held(0));
      const deadlock = prismaError("P2034");
      prisma.$transaction.mockRejectedValueOnce(deadlock);
      await expect(service.reserveUploadBytes(event, [buildRow(1024)])).resolves.toHaveLength(1);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);

      prisma.$transaction.mockClear();
      prisma.$transaction.mockRejectedValue(deadlock);
      await expect(service.reserveUploadBytes(event, [buildRow(1024)])).rejects.toBe(deadlock);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it("refuses a key that another event's request used at the same moment", async () => {
      prisma.$transaction.mockRejectedValue(prismaError("P2002"));

      await expect(service.reserveUploadBytes(event, [buildRow(1024)])).rejects.toMatchObject({
        response: { code: "UPLOAD_REQUEST_KEY_USED" },
      });
    });

    it("passes on any other error", async () => {
      prisma.$transaction.mockRejectedValue(new Error("connection reset"));

      await expect(service.reserveUploadBytes(event, [buildRow(1024)])).rejects.toThrow("connection reset");

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    describe("with request keys", () => {
      const key = "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11";
      const otherKey = "1c1b5b4f-6f1d-4d68-8b46-7f2e2b6f0d22";
      const keyRows = { userId, scope: "UPLOAD_SLOT" };
      const hashFile = ({ eventId: id, contentType, sizeBytes }: UploadReservationRow) =>
        hashRequestDetails([id, contentType, sizeBytes]);
      /** The photo an earlier request reserved for `row`, `minutesAgo`. */
      const earlierPhoto = (row: UploadReservationRow, minutesAgo: number, overrides: Partial<Photo> = {}): Photo => ({
        id: randomUUID(),
        s3Key: `photos/${eventId}/earlier`,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        status: PhotoStatus.PENDING,
        sha256: null,
        foundInS3At: null,
        addedById: userId,
        eventId,
        createdAt: new Date(Date.now() - minutesAgo * 60_000),
        updatedAt: new Date(),
        ...overrides,
      });
      /** The key an earlier request kept for `row`: for `photo`, or for one that is gone since. */
      const earlierKey = (row: UploadReservationRow, photo: Photo | null, askedFor: UploadReservationRow = row) => {
        tx.requestKey.findMany.mockResolvedValue([
          {
            ...keyRows,
            key: row.requestKey!,
            detailsHash: hashFile(askedFor),
            resourceId: photo?.id ?? randomUUID(),
            createdAt: new Date(),
          },
        ]);
        tx.photo.findMany.mockResolvedValue(photo ? [photo] : []);
      };

      it("answers a file asked for before with the photo reserved then, and adds only the new one", async () => {
        const [asked, added] = [buildRow(100, key), buildRow(200, otherKey)];
        const earlier = earlierPhoto(asked, 20);
        earlierKey(asked, earlier);
        tx.photo.aggregate.mockResolvedValue(held(100));

        const reservations = await service.reserveUploadBytes(event, [asked, added]);

        expect(reservations.map(({ id }) => id)).toEqual([earlier.id, added.id]);
        // The earlier URL's hour keeps running, so the cleanup never takes a photo whose URL still works.
        expect(reservations[0].urlSecondsLeft).toBeGreaterThanOrEqual(40 * 60 - 1);
        expect(reservations[0].urlSecondsLeft).toBeLessThanOrEqual(40 * 60);
        expect(tx.requestKey.findMany).toHaveBeenCalledWith({ where: { ...keyRows, key: { in: [key, otherKey] } } });
        expect(tx.photo.findMany).toHaveBeenCalledWith({ where: { id: { in: [earlier.id] } } });
        expect(tx.photo.createMany).toHaveBeenCalledWith({ data: [photoRow(added)] });
        expect(tx.requestKey.createMany).toHaveBeenCalledWith({
          data: [{ ...keyRows, key: otherKey, detailsHash: hashFile(added), resourceId: added.id }],
        });
        expect(tx.photo.deleteMany).not.toHaveBeenCalled();
        expect(tx.requestKey.deleteMany).not.toHaveBeenCalled();
      });

      it("answers a repeat even when its own photos filled the gallery", async () => {
        const asked = buildRow(100, key);
        earlierKey(asked, earlierPhoto(asked, 1));
        tx.photo.aggregate.mockResolvedValue(held(maxGalleryBytes));

        await expect(service.reserveUploadBytes(event, [asked])).resolves.toHaveLength(1);
        expect(tx.photo.createMany).not.toHaveBeenCalled();
        expect(tx.requestKey.createMany).not.toHaveBeenCalled();
      });

      it("renews the same photo once the URL has run out, keeping its storage key", async () => {
        const asked = buildRow(100, key);
        const earlier = earlierPhoto(asked, 60);
        earlierKey(asked, earlier);
        tx.photo.updateMany.mockImplementation((({ data }: { data: { createdAt: Date } }) => {
          tx.photo.findMany.mockResolvedValue([{ ...earlier, ...data }]);
          return Promise.resolve({ count: 1 });
        }) as never);

        const [reservation] = await service.reserveUploadBytes(event, [asked]);

        expect(reservation).toMatchObject({
          id: earlier.id,
          s3Key: earlier.s3Key,
          urlSecondsLeft: UPLOAD_URL_TTL_SECONDS,
        });
        const [[renewal]] = tx.photo.updateMany.mock.calls;
        expect(renewal.where).toEqual({ id: { in: [earlier.id] }, status: PhotoStatus.PENDING });
        expect(renewal.data.createdAt).toBeInstanceOf(Date);
        expect(tx.photo.deleteMany).not.toHaveBeenCalled();
        expect(tx.photo.createMany).not.toHaveBeenCalled();
      });

      it("frees a key whose photo is gone and reserves the file anew under it", async () => {
        const asked = buildRow(100, key);
        earlierKey(asked, null);
        tx.photo.aggregate.mockResolvedValue(held(0));

        const [reservation] = await service.reserveUploadBytes(event, [asked]);

        expect(reservation.id).toBe(asked.id);
        expect(tx.requestKey.deleteMany).toHaveBeenCalledWith({ where: { ...keyRows, key: { in: [key] } } });
        expect(tx.photo.createMany).toHaveBeenCalledWith({ data: [photoRow(asked)] });
        expect(tx.requestKey.createMany).toHaveBeenCalledWith({
          data: [{ ...keyRows, key, detailsHash: hashFile(asked), resourceId: asked.id }],
        });
        expect(tx.requestKey.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
          tx.requestKey.createMany.mock.invocationCallOrder[0],
        );
      });

      it.each<[string, Partial<UploadReservationRow>]>([
        ["another size", { sizeBytes: 101 }],
        ["another type", { contentType: "image/png" }],
        ["another event", { eventId: "77777777-7777-7777-7777-777777777777" }],
      ])("refuses a key given for %s, reserving nothing", async (_name, first) => {
        const asked = buildRow(100, key);
        earlierKey(asked, earlierPhoto(asked, 1), { ...asked, ...first });

        await expect(service.reserveUploadBytes(event, [asked, buildRow(5, otherKey)])).rejects.toMatchObject({
          response: { code: "UPLOAD_REQUEST_KEY_USED" },
        });
        expect(tx.photo.createMany).not.toHaveBeenCalled();
        expect(tx.requestKey.createMany).not.toHaveBeenCalled();
      });

      it("refuses a key whose photo is already in the event, reserving nothing", async () => {
        const asked = buildRow(100, key);
        earlierKey(asked, earlierPhoto(asked, 1, { status: PhotoStatus.READY }));

        await expect(service.reserveUploadBytes(event, [asked, buildRow(5, otherKey)])).rejects.toMatchObject({
          response: { code: "UPLOAD_REQUEST_KEY_USED" },
        });
        expect(tx.photo.createMany).not.toHaveBeenCalled();
        expect(tx.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("looks nothing up for an app that sends no keys", async () => {
        tx.photo.aggregate.mockResolvedValue(held(0));

        await service.reserveUploadBytes(event, [buildRow(100), buildRow(100)]);

        expect(tx.requestKey.findMany).not.toHaveBeenCalled();
        expect(tx.photo.findMany).not.toHaveBeenCalled();
        expect(tx.requestKey.createMany).not.toHaveBeenCalled();
      });
    });
  });
});
