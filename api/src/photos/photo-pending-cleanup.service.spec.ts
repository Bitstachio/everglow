import { Test, TestingModule } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { PhotoStatus, Prisma, PrismaClient } from "generated/prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PhotoPendingCleanupService } from "./photo-pending-cleanup.service";
import { EXPIRED_UPLOAD_SLOT_AGE_SECONDS, UPLOAD_URL_TTL_SECONDS } from "./photos.constants";

// An original and the image processor's two renditions of it, deleted in one batch.
const withDerivatives = (key: string): string[] => [key, `derived/${key}/thumb.webp`, `derived/${key}/large.jpg`];

describe("PhotoPendingCleanupService", () => {
  let service: PhotoPendingCleanupService;
  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { deleteObjects: jest.Mock; headObject: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock; warn: jest.Mock };

  const userId = "11111111-1111-1111-1111-111111111111";
  const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const otherPhotoId = "cccccccc-cccc-cccc-cccc-cccccccccccc";
  const eventId = "66666666-6666-6666-6666-666666666666";
  const s3Key = `photos/${userId}/${eventId}/${photoId}`;
  const otherS3Key = `photos/${userId}/${eventId}/${otherPhotoId}`;

  const noExpired = { scanned: 0, released: 0, retained: 0, failed: 0 };

  /** First findMany call is the stale tier, second is the expired tier. */
  const stubTiers = (stale: unknown[], expired: unknown[] = []) => {
    prisma.photo.findMany.mockResolvedValueOnce(stale as never).mockResolvedValueOnce(expired as never);
  };

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    s3Service = {
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
      headObject: jest.fn().mockResolvedValue({ exists: false }),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn(), warn: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PhotoPendingCleanupService,
        { provide: PrismaService, useValue: prisma },
        { provide: S3Service, useValue: s3Service },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === "photos.pendingCleanupMaxAgeHours") return 24;
              if (key === "photos.pendingCleanupBatchSize") return 100;
              throw new Error(`Unexpected config key: ${key}`);
            }),
          },
        },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(PhotoPendingCleanupService);
  });

  describe("stale tier", () => {
    it("deletes stale pending photos from the database, then from S3", async () => {
      stubTiers([{ id: photoId, s3Key, eventId }]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toEqual({ scanned: 1, deleted: 1, failed: 0, expired: noExpired });
      expect(prisma.photo.findMany).toHaveBeenNthCalledWith(1, {
        where: { status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
        orderBy: { createdAt: "asc" },
        take: 100,
        select: { id: true, s3Key: true, eventId: true },
      });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(s3Key));
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: photoId, status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
      });
      expect(prisma.photo.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
    });

    it("returns zero counts when there is nothing to clean up", async () => {
      stubTiers([]);

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toEqual({ scanned: 0, deleted: 0, failed: 0, expired: noExpired });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("continues when one photo's row delete fails and leaves its object for a later run", async () => {
      stubTiers([
        { id: photoId, s3Key, eventId },
        { id: otherPhotoId, s3Key: otherS3Key, eventId },
      ]);
      prisma.photo.deleteMany.mockRejectedValueOnce(new Error("db down")).mockResolvedValue({ count: 1 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toEqual({ scanned: 2, deleted: 1, failed: 1, expired: noExpired });
      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(otherS3Key));
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.pending_cleanup.failed", photoId }),
        expect.any(String),
      );
    });

    it("counts the row deleted and leaves the object to the orphan reconciler when S3 refuses it", async () => {
      stubTiers([{ id: photoId, s3Key, eventId }]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toEqual({ scanned: 1, deleted: 1, failed: 0, expired: noExpired });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.pending_cleanup.object_left", photoId }),
        expect.any(String),
      );
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe("stale tier racing the uploader", () => {
    interface FakePhoto {
      id: string;
      s3Key: string;
      eventId: string;
      status: PhotoStatus;
    }

    let photos: FakePhoto[];

    const matches = (row: FakePhoto, where: Prisma.PhotoWhereInput): boolean =>
      Object.entries(where).every(([field, filter]) => {
        if (field === "id") return row.id === filter;
        if (field === "status") return row.status === filter;
        throw new Error(`fake photo table: unsupported filter ${field}`);
      });

    /**
     * The stale scan returns the rows as they were, then `afterScan` runs: the
     * uploader's confirm or cancel landing between the scan and the delete.
     * Deletes evaluate their where clause against the table as it is by then.
     */
    const stubRace = (afterScan: () => void) => {
      photos = [{ id: photoId, s3Key, eventId, status: PhotoStatus.PENDING }];
      prisma.photo.findMany
        .mockImplementationOnce((() => {
          const scanned = photos.map(({ id, s3Key: key, eventId: event }) => ({ id, s3Key: key, eventId: event }));
          afterScan();
          return Promise.resolve(scanned);
        }) as never)
        .mockResolvedValueOnce([]);
      prisma.photo.delete.mockImplementation((({ where }: { where: Prisma.PhotoWhereInput }) => {
        const row = photos.find((candidate) => matches(candidate, where));
        if (!row) {
          return Promise.reject(
            new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", {
              code: "P2025",
              clientVersion: "7.8.0",
            }),
          );
        }
        photos = photos.filter((candidate) => candidate !== row);
        return Promise.resolve(row);
      }) as never);
      prisma.photo.deleteMany.mockImplementation((({ where }: { where: Prisma.PhotoWhereInput }) => {
        const before = photos.length;
        photos = photos.filter((candidate) => !matches(candidate, where));
        return Promise.resolve({ count: before - photos.length });
      }) as never);
    };

    it("keeps a stale slot that a concurrent confirm made READY after the scan, with its object", async () => {
      stubRace(() => {
        photos[0].status = PhotoStatus.READY;
      });

      const result = await service.cleanupStalePendingPhotos();

      expect(photos).toEqual([{ id: photoId, s3Key, eventId, status: PhotoStatus.READY }]);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(result).toMatchObject({ scanned: 1, deleted: 0, failed: 0 });
    });

    it("counts a stale slot the uploader cancelled meanwhile as gone, not as failed", async () => {
      stubRace(() => {
        photos = [];
      });

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toMatchObject({ scanned: 1, failed: 0 });
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe("expired tier", () => {
    it("only considers rows between the expired cutoff and the stale cutoff", async () => {
      const now = new Date("2026-09-21T12:00:00.000Z");
      jest.useFakeTimers({ now });
      try {
        stubTiers([], []);

        await service.cleanupStalePendingPhotos();

        expect(prisma.photo.findMany).toHaveBeenNthCalledWith(2, {
          where: {
            status: PhotoStatus.PENDING,
            foundInS3At: null,
            createdAt: {
              // Lower bound is the stale tier's cutoff (24h); upper bound is URL TTL plus grace.
              gte: new Date(now.getTime() - 24 * 60 * 60 * 1000),
              lt: new Date(now.getTime() - EXPIRED_UPLOAD_SLOT_AGE_SECONDS * 1000),
            },
          },
          orderBy: { createdAt: "asc" },
          take: 100,
          select: { id: true, s3Key: true, eventId: true },
        });
        expect(EXPIRED_UPLOAD_SLOT_AGE_SECONDS).toBeGreaterThan(UPLOAD_URL_TTL_SECONDS);
      } finally {
        jest.useRealTimers();
      }
    });

    it("releases an expired slot whose key holds no object, without touching S3 objects", async () => {
      stubTiers([], [{ id: photoId, s3Key, eventId }]);
      s3Service.headObject.mockResolvedValue({ exists: false });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result.expired).toEqual({ scanned: 1, released: 1, retained: 0, failed: 0 });
      expect(s3Service.headObject).toHaveBeenCalledWith(s3Key);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: photoId, status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
      });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("keeps an expired slot whose object landed, so the uploader can still confirm it", async () => {
      stubTiers([], [{ id: photoId, s3Key, eventId }]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 10 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result.expired).toEqual({ scanned: 1, released: 0, retained: 1, failed: 0 });
      // Remembered, so the next run doesn't ask S3 again.
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: photoId, status: PhotoStatus.PENDING },
        data: { foundInS3At: expect.any(Date) as Date },
      });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("leaves a slot whose URL a repeated request renewed after the scan", async () => {
      stubTiers([{ id: photoId, s3Key, eventId }], [{ id: otherPhotoId, s3Key: otherS3Key, eventId }]);
      s3Service.headObject.mockResolvedValue({ exists: false });
      // The renewal moved createdAt past both cutoffs, so neither guarded delete matches.
      prisma.photo.deleteMany.mockImplementation((({ where }: { where: { createdAt: { lt: Date } } }) =>
        Promise.resolve({ count: where.createdAt.lt.getTime() > Date.now() - 60_000 ? 1 : 0 })) as never);

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toMatchObject({ deleted: 0, failed: 0, expired: { released: 0, failed: 0 } });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("does not count a row that a concurrent confirm flipped to READY", async () => {
      stubTiers([], [{ id: photoId, s3Key, eventId }]);
      s3Service.headObject.mockResolvedValue({ exists: false });
      // The status guard on the delete matched nothing.
      prisma.photo.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result.expired).toEqual({ scanned: 1, released: 0, retained: 0, failed: 0 });
    });

    it("continues past a failed head check and leaves that row for the next run", async () => {
      stubTiers(
        [],
        [
          { id: photoId, s3Key, eventId },
          { id: otherPhotoId, s3Key: otherS3Key, eventId },
        ],
      );
      s3Service.headObject.mockRejectedValueOnce(new Error("s3 down")).mockResolvedValueOnce({ exists: false });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result.expired).toEqual({ scanned: 2, released: 1, retained: 0, failed: 1 });
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: otherPhotoId, status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
      });
    });

    it("runs after the stale tier and reports both", async () => {
      stubTiers([{ id: photoId, s3Key, eventId }], [{ id: otherPhotoId, s3Key: otherS3Key, eventId }]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.cleanupStalePendingPhotos();

      expect(result).toEqual({
        scanned: 1,
        deleted: 1,
        failed: 0,
        expired: { scanned: 1, released: 1, retained: 0, failed: 0 },
      });
      // The stale slot's row goes first, then the expired one's HEAD and row.
      expect(prisma.photo.deleteMany).toHaveBeenNthCalledWith(1, {
        where: { id: photoId, status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
      });
      expect(prisma.photo.deleteMany).toHaveBeenNthCalledWith(2, {
        where: { id: otherPhotoId, status: PhotoStatus.PENDING, createdAt: { lt: expect.any(Date) as Date } },
      });
    });
  });
});
