import { prismaQuery } from "@casl/prisma";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { ApiException } from "src/common/errors/api.exception";
import { Test, TestingModule } from "@nestjs/testing";
import { Event, EventAccess, Photo, Prisma, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { AbilityFactory } from "src/casl/ability.factory";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { UserWithDetails } from "src/users/users.types";
import { UploadFileDto } from "./dto/create-upload-urls.dto";
import { buildPhotoS3Key, PHOTO_HASH_TIMEOUT_MS, UPLOAD_URL_TTL_SECONDS } from "./photos.constants";
import { PhotoStorageService } from "./photo-storage.service";
import { UploadReservationRow } from "./photo-request-key";
import { PhotosService } from "./photos.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";

// An original and the image processor's two renditions of it, deleted in one batch.
const withDerivatives = (key: string): string[] => [key, `derived/${key}/thumb.webp`, `derived/${key}/large.jpg`];

describe("PhotosService", () => {
  let evidenceService: EvidenceServiceMock;
  let service: PhotosService;
  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: {
    getPresignedUploadUrl: jest.Mock;
    getPresignedDownloadUrl: jest.Mock;
    headObject: jest.Mock;
    deleteObjects: jest.Mock;
    sha256OfObject: jest.Mock;
  };
  let identicalCopiesService: { findRemovedImages: jest.Mock; removeCopies: jest.Mock };
  let photoStorageService: { reserveUploadBytes: jest.Mock };
  let photoVisibilityService: { whereVisibleTo: jest.Mock; isVisibleTo: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock; debug: jest.Mock };

  const callerId = "11111111-1111-1111-1111-111111111111";
  const eventId = "66666666-6666-6666-6666-666666666666";
  const now = new Date("2026-06-10T12:00:00.000Z");

  const callerWithoutDetails: UserWithDetails = {
    id: callerId,
    providerSub: "auth0|caller",
    deletionStartedAt: null,
    auth0DeletedAt: null,
    deletionPhotoPolicy: null,
    deletionAttempts: 0,
    deletionClaimedUntil: null,
    termsAcceptedAt: null,
    platformRole: null,
    suspendedAt: null,
    createdAt: now,
    updatedAt: now,
    details: null,
  };

  const callerWithDetails: UserWithDetails = {
    ...callerWithoutDetails,
    details: {
      id: "33333333-3333-3333-3333-333333333333",
      userId: callerId,
      username: "caller",
      name: "Caller",
      avatarS3Key: null,
      avatarSha256: null,
      createdAt: now,
      updatedAt: now,
    },
  };

  const event: Event = {
    id: eventId,
    title: "Summer BBQ",
    description: null,
    date: new Date("2026-08-15T18:00:00.000Z"),
    timezone: "UTC",
    creatorId: callerId,
    invitationUrl: "invite-token",
    coverS3Key: null,
    coverSha256: null,
    coverUpdatedById: null,
    underReviewAt: null,
    suspendedAt: null,
    planId: "f0000000-0000-4000-8000-000000000001",
    bonusStorageBytes: 0n,
    galleryWindowDays: null,
    galleryOpensAt: new Date("2026-08-15T18:00:00.000Z"),
    galleryClosesAt: null,
    galleryClosedAt: null,
    galleryEmptiedAt: null,
    deactivatedAt: null,
    deactivatedById: null,
    createdAt: now,
    updatedAt: now,
  };

  const callerAccess = (accessLevel: EventAccess["accessLevel"]): EventAccess => ({
    id: "44444444-4444-4444-4444-444444444444",
    userId: callerId,
    eventId,
    accessLevel,
    createdAt: now,
    updatedAt: now,
  });

  const eventWithAccess = (access: EventAccess[]) => ({
    ...event,
    eventAccesses: access,
    _count: { eventAccesses: 5 },
  });

  // Stands in for whatever PhotoVisibilityService decides; its rules have their own spec.
  const visibilityWhere = { id: { notIn: ["hidden-photo"] } };

  const files: UploadFileDto[] = [
    { contentType: "image/jpeg", sizeBytes: 1024 },
    { contentType: "image/png", sizeBytes: 2048 },
  ];

  const hashOf = (key: string) =>
    key
      .replace(/[^0-9a-f]/g, "")
      .slice(-64)
      .padStart(64, "0");

  const buildPhoto = (photoId: string, overrides: Partial<Photo> = {}): Photo => ({
    id: photoId,
    eventId,
    addedById: callerId,
    s3Key: buildPhotoS3Key(eventId, photoId),
    contentType: "image/jpeg",
    sizeBytes: 1024,
    status: "PENDING",
    sha256: null,
    foundInS3At: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.user.findMany.mockResolvedValue([]);
    s3Service = {
      getPresignedUploadUrl: jest.fn().mockResolvedValue("https://signed-put"),
      getPresignedDownloadUrl: jest
        .fn()
        .mockImplementation(({ key }: { key: string }) =>
          Promise.resolve(
            !key.startsWith("derived/")
              ? "https://signed-get"
              : key.endsWith("/large.jpg")
                ? "https://signed-display"
                : "https://signed-thumb",
          ),
        ),
      headObject: jest.fn(),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
      // Each original hashes to a digest derived from its key, so tests can tell them apart.
      sha256OfObject: jest.fn((key: string) => Promise.resolve(hashOf(key))),
    };
    identicalCopiesService = {
      findRemovedImages: jest.fn().mockResolvedValue(new Map()),
      removeCopies: jest.fn().mockResolvedValue([]),
    };
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    photoStorageService = {
      reserveUploadBytes: jest.fn((_event: unknown, rows: UploadReservationRow[]) =>
        Promise.resolve(rows.map((row) => ({ ...row, urlSecondsLeft: UPLOAD_URL_TTL_SECONDS }))),
      ),
    };
    photoVisibilityService = {
      whereVisibleTo: jest.fn().mockResolvedValue(visibilityWhere),
      isVisibleTo: jest.fn().mockResolvedValue(true),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

    evidenceService = buildEvidenceServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PhotosService,
        AbilityFactory,
        { provide: PrismaService, useValue: prisma },
        { provide: S3Service, useValue: s3Service },
        { provide: EvidenceService, useValue: evidenceService },
        { provide: IdenticalCopiesService, useValue: identicalCopiesService },
        { provide: PhotoStorageService, useValue: photoStorageService },
        { provide: PhotoVisibilityService, useValue: photoVisibilityService },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(PhotosService);
  });

  describe("createUploadSlots", () => {
    it("throws NotFoundException when the event does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toBeInstanceOf(NotFoundException);
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller is not a member of the event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]) as never);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toBeInstanceOf(ForbiddenException);
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller is a viewer", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toMatchObject({
        response: { code: "VIEWER_CANNOT_UPLOAD" },
      });
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("refuses new photos while the event is under review, organizers included", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([callerAccess("ORGANIZER")]),
        underReviewAt: new Date(),
      } as never);

      const failure = await service.createUploadSlots(eventId, callerId, files).catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(ApiException);
      expect((failure as ApiException).getResponse()).toEqual({
        code: "EVENT_UNDER_REVIEW",
        message: resolveApiErrorMessage("EVENT_UNDER_REVIEW"),
      });
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("refuses new photos in a suspended event, organizers included", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([callerAccess("ORGANIZER")]),
        suspendedAt: new Date(),
      } as never);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toMatchObject({
        response: { code: "EVENT_SUSPENDED" },
      });
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("denies access when the caller has not completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toThrow(ForbiddenException);
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
    });

    it("propagates a full gallery and mints no URLs when the reservation is refused", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);
      photoStorageService.reserveUploadBytes.mockRejectedValue(new ApiException("EVENT_STORAGE_LIMIT_REACHED"));

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toMatchObject({
        response: { code: "EVENT_STORAGE_LIMIT_REACHED" },
      });
      expect(photoStorageService.reserveUploadBytes).toHaveBeenCalledTimes(1);
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("propagates ApiException and mints no URLs when the reservation keeps conflicting", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);
      photoStorageService.reserveUploadBytes.mockRejectedValue(new ApiException("STORAGE_RESERVATION_CONFLICT"));

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toBeInstanceOf(ApiException);
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("never inserts rows outside the quota reservation", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);

      await service.createUploadSlots(eventId, callerId, files);

      expect(prisma.photo.createMany).not.toHaveBeenCalled();
      expect(prisma.photo.create).not.toHaveBeenCalled();
    });

    it.each(["ORGANIZER", "PARTICIPANT"] as const)(
      "reserves room in the event's gallery for the PENDING rows, then returns presigned slots for a %s",
      async (accessLevel) => {
        prisma.user.findUnique.mockResolvedValue(callerWithDetails);
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess(accessLevel)]) as never);

        const slots = await service.createUploadSlots(eventId, callerId, files);

        expect(photoStorageService.reserveUploadBytes).toHaveBeenCalledTimes(1);
        const [reservedFor, rows] = photoStorageService.reserveUploadBytes.mock.calls[0] as [
          { id: string },
          Record<string, unknown>[],
        ];
        // The gallery's room is checked per event now, not against the uploader.
        expect(reservedFor.id).toBe(eventId);
        expect(rows).toHaveLength(files.length);
        for (const [index, row] of rows.entries()) {
          expect(row).toMatchObject({
            eventId,
            addedById: callerId,
            contentType: files[index].contentType,
            sizeBytes: files[index].sizeBytes,
            status: "PENDING",
            s3Key: buildPhotoS3Key(eventId, row.id as string),
          });
        }

        expect(slots).toHaveLength(files.length);
        for (const [index, slot] of slots.entries()) {
          expect(slot).toEqual({
            photoId: rows[index].id,
            uploadUrl: "https://signed-put",
            expiresAt: expect.any(Date) as Date,
          });
        }
        expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith({
          key: rows[0].s3Key,
          contentType: files[0].contentType,
          contentLength: files[0].sizeBytes,
          expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
        });
        // URLs are minted only after the reservation has committed.
        expect(photoStorageService.reserveUploadBytes.mock.invocationCallOrder[0]).toBeLessThan(
          s3Service.getPresignedUploadUrl.mock.invocationCallOrder[0],
        );
      },
    );

    it("signs an earlier photo's own key for a file asked for again, for what is left of its hour", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);
      const requestKey = "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11";
      const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const earlier = { id: photoId, s3Key: "photos/event/earlier", contentType: "image/jpeg", sizeBytes: 1024 };
      photoStorageService.reserveUploadBytes.mockResolvedValue([{ ...earlier, urlSecondsLeft: 600 }]);

      const before = Date.now();
      const [slot] = await service.createUploadSlots(eventId, callerId, [{ ...files[0], requestKey }]);

      const [, rows] = photoStorageService.reserveUploadBytes.mock.calls[0] as [unknown, UploadReservationRow[]];
      expect(rows[0].requestKey).toBe(requestKey);
      expect(slot.photoId).toBe(photoId);
      expect(slot.expiresAt.getTime() - before).toBeGreaterThanOrEqual(600_000);
      expect(slot.expiresAt.getTime() - before).toBeLessThan(605_000);
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith({
        key: earlier.s3Key,
        contentType: earlier.contentType,
        contentLength: earlier.sizeBytes,
        expiresInSeconds: 600,
      });
      expect(logger.info).toHaveBeenCalledWith(
        { event: "photo.upload_slots.repeated", eventId, callerId, repeated: 1, requested: 1 },
        expect.any(String),
      );
    });

    it("answers EVENT_SUSPENDED, not EVENT_UNDER_REVIEW, when the event is both suspended and under review", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([callerAccess("ORGANIZER")]),
        suspendedAt: new Date(),
        underReviewAt: new Date(),
      } as never);

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toMatchObject({
        response: { code: "EVENT_SUSPENDED" },
      });
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });

    it("checks membership before suspension, so a non-member of a suspended event gets the bare 403", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue({ ...eventWithAccess([]), suspendedAt: new Date() } as never);

      const error: unknown = await service
        .createUploadSlots(eventId, callerId, files)
        .catch((caught: unknown) => caught);

      // A caller with no access learns nothing about the event, its suspension included.
      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error).not.toBeInstanceOf(ApiException);
      expect(photoStorageService.reserveUploadBytes).not.toHaveBeenCalled();
    });
  });

  describe("createUploadSlots when presigning fails", () => {
    const presignError = new Error("presign down");

    const reservedIds = () => {
      const [, rows] = photoStorageService.reserveUploadBytes.mock.calls[0] as [string, { id: string }[]];
      return rows.map((row) => row.id);
    };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("ORGANIZER")]) as never);
      s3Service.getPresignedUploadUrl.mockRejectedValue(presignError);
    });

    it("releases the reserved PENDING rows and rethrows", async () => {
      prisma.photo.deleteMany.mockResolvedValue({ count: files.length });

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toBe(presignError);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: reservedIds() }, status: "PENDING" },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.upload_slots.presign_failed", released: files.length, audit: true }),
        expect.any(String),
      );
    });

    it("still rethrows the presign error when the release itself fails", async () => {
      prisma.photo.deleteMany.mockRejectedValue(new Error("db down"));

      await expect(service.createUploadSlots(eventId, callerId, files)).rejects.toBe(presignError);

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.upload_slots.presign_failed", photoIds: reservedIds() }),
        expect.any(String),
      );
    });

    it("releases every reserved row when only one of several presigns fails", async () => {
      const batch: UploadFileDto[] = [...files, { contentType: "image/heic", sizeBytes: 4096 }];
      // Only the second file's URL fails; the other two were minted but never reach the client.
      s3Service.getPresignedUploadUrl
        .mockReset()
        .mockResolvedValueOnce("https://signed-put")
        .mockRejectedValueOnce(presignError)
        .mockResolvedValueOnce("https://signed-put");
      prisma.photo.deleteMany.mockResolvedValue({ count: batch.length });

      await expect(service.createUploadSlots(eventId, callerId, batch)).rejects.toBe(presignError);

      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledTimes(batch.length);
      expect(reservedIds()).toHaveLength(batch.length);
      expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: reservedIds() }, status: "PENDING" },
      });
    });
  });

  describe("confirmUploads", () => {
    const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const otherPhotoId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

    const releaseOf = (...ids: string[]) => ({ where: { id: { in: ids }, status: "PENDING" } });

    beforeEach(() => {
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
    });

    it("throws NotFoundException when the event does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.confirmUploads(eventId, callerId, [photoId])).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller is a viewer", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);

      await expect(service.confirmUploads(eventId, callerId, [photoId])).rejects.toMatchObject({
        response: { code: "VIEWER_CANNOT_UPLOAD" },
      });
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("reports NOT_FOUND for photo ids that are not the caller's pending uploads in the event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "NOT_FOUND" }]);
      // Scoped to the caller's own rows: another member's slot is neither confirmed nor released.
      expect(prisma.photo.findMany).toHaveBeenCalledWith({
        where: { id: { in: [photoId] }, eventId, addedById: callerId },
      });
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("reports READY without re-verifying photos that are already READY", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId, { status: "READY" })]);

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "READY" }]);
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
    });

    it("reports MISSING and releases the slot when the object is not in S3", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: false });

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "MISSING" }]);
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      // Nothing was uploaded, so there is no object to remove: only the row goes.
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(photoId));
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "photo.upload_slots.rejected",
          eventId,
          callerId,
          missing: 1,
          mismatched: 0,
          released: 1,
          audit: true,
        }),
        expect.any(String),
      );
    });

    it.each([
      ["contentType", { contentType: "image/png", sizeBytes: 1024 }],
      ["sizeBytes", { contentType: "image/jpeg", sizeBytes: 999 }],
      ["how it was stored", { contentType: "image/jpeg", sizeBytes: 1024, contentEncoding: "gzip" }],
    ])("reports MISMATCHED and removes the object and the slot when the upload differs in %s", async (_field, head) => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, ...head });

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "MISMATCHED" }]);
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      // Object first, then the row, same order as a manual delete.
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(buildPhotoS3Key(eventId, photoId)));
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(photoId));
      expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.deleteMany.mock.invocationCallOrder[0],
      );
    });

    it("keeps the row for the sweeper when a mismatched object cannot be deleted", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 999 });
      s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "MISMATCHED" }]);
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.upload_rejected.object_retained", photoId, eventId, callerId }),
        expect.any(String),
      );
    });

    it("releases only the rejected slots of a mixed batch", async () => {
      const mismatchedPhotoId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([
        buildPhoto(photoId),
        buildPhoto(otherPhotoId),
        buildPhoto(mismatchedPhotoId, { contentType: "image/png" }),
      ]);
      s3Service.headObject.mockImplementation((key: string) => {
        if (key.endsWith(photoId)) return Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
        if (key.endsWith(otherPhotoId)) return Promise.resolve({ exists: false });
        return Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      });
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });
      prisma.photo.deleteMany.mockResolvedValue({ count: 2 });

      const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId, mismatchedPhotoId]);

      expect(results).toEqual([
        { photoId, status: "READY" },
        { photoId: otherPhotoId, status: "MISSING" },
        { photoId: mismatchedPhotoId, status: "MISMATCHED" },
      ]);
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: photoId, status: "PENDING" },
        data: { status: "READY", sha256: hashOf(buildPhotoS3Key(eventId, photoId)) },
      });
      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(
        withDerivatives(buildPhotoS3Key(eventId, mismatchedPhotoId)),
      );
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(otherPhotoId, mismatchedPhotoId));
    });

    it("flips verified photos to READY and reports per-photo results for a mixed batch", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId), buildPhoto(otherPhotoId)]);
      s3Service.headObject
        .mockResolvedValueOnce({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 })
        .mockResolvedValueOnce({ exists: false });
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

      expect(results).toEqual([
        { photoId, status: "READY" },
        { photoId: otherPhotoId, status: "MISSING" },
      ]);
      expect(s3Service.headObject).toHaveBeenCalledWith(buildPhotoS3Key(eventId, photoId));
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: photoId, status: "PENDING" },
        data: { status: "READY", sha256: hashOf(buildPhotoS3Key(eventId, photoId)) },
      });
      // Only the verified original is read and hashed.
      expect(s3Service.sha256OfObject).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(otherPhotoId));
    });

    it("records each confirmed photo's own hash", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId), buildPhoto(otherPhotoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

      for (const id of [photoId, otherPhotoId]) {
        const key = buildPhotoS3Key(eventId, id);
        expect(s3Service.sha256OfObject).toHaveBeenCalledWith(key, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
        expect(prisma.photo.updateMany).toHaveBeenCalledWith({
          where: { id, status: "PENDING" },
          data: { status: "READY", sha256: hashOf(key) },
        });
      }
      expect(identicalCopiesService.findRemovedImages).toHaveBeenCalledWith([
        hashOf(buildPhotoS3Key(eventId, photoId)),
        hashOf(buildPhotoS3Key(eventId, otherPhotoId)),
      ]);
    });

    it("confirms a photo without a hash when it can't be read, for the backfill to hash later", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      s3Service.sha256OfObject.mockRejectedValue(new Error("timeout"));
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const results = await service.confirmUploads(eventId, callerId, [photoId]);

      expect(results).toEqual([{ photoId, status: "READY" }]);
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: photoId, status: "PENDING" },
        data: { status: "READY", sha256: null },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.hash_failed", eventId, callerId, unhashed: 1 }),
        expect.any(String),
      );
    });

    describe("an upload with the bytes of a removed intimate image", () => {
      const matchingKey = () => buildPhotoS3Key(eventId, photoId);

      beforeEach(() => {
        prisma.user.findUnique.mockResolvedValue(callerWithDetails);
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
        prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId), buildPhoto(otherPhotoId)]);
        s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
        identicalCopiesService.findRemovedImages.mockResolvedValue(new Map([[hashOf(matchingKey()), "report-1"]]));
      });

      it("refuses the confirm with 422 and discards only that upload", async () => {
        const error: unknown = await service
          .confirmUploads(eventId, callerId, [photoId, otherPhotoId])
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ApiException);
        expect((error as ApiException).getStatus()).toBe(422);
        expect(error).toMatchObject({ response: { code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" } });
        // The object and its renditions, then the slot.
        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(matchingKey()));
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(photoId));
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "photo.upload_refused.removed_image", refused: 1, audit: true }),
          expect.any(String),
        );
      });

      it("leaves the other photos PENDING, so confirming them again gives their own verdicts", async () => {
        await expect(service.confirmUploads(eventId, callerId, [photoId, otherPhotoId])).rejects.toBeInstanceOf(
          ApiException,
        );

        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(1);
      });

      it("removes a photo whose image was removed between the check and the READY flip", async () => {
        identicalCopiesService.findRemovedImages
          .mockReset()
          .mockResolvedValueOnce(new Map())
          .mockResolvedValueOnce(new Map([[hashOf(matchingKey()), "report-1"]]));
        identicalCopiesService.removeCopies.mockResolvedValue(["linked-1"]);
        prisma.photo.updateMany.mockResolvedValue({ count: 1 });

        await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        // Checked again after the flip: the removal's search ran before these were READY.
        expect(identicalCopiesService.findRemovedImages).toHaveBeenCalledTimes(2);
        expect(identicalCopiesService.removeCopies.mock.invocationCallOrder[0]).toBeGreaterThan(
          prisma.photo.updateMany.mock.invocationCallOrder[1],
        );
        expect(identicalCopiesService.removeCopies).toHaveBeenCalledWith(["report-1"]);
        expect(evidenceService.discardImages).toHaveBeenCalledWith(["linked-1"]);
      });

      it("keeps the row when the object can't be deleted, so it can never become READY", async () => {
        s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));

        await expect(service.confirmUploads(eventId, callerId, [photoId])).rejects.toMatchObject({
          response: { code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" },
        });
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      });
    });

    describe("a second copy of a photo already in the event", () => {
      const existingPhotoId = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
      const sameBytes = "ab".repeat(32);

      beforeEach(() => {
        prisma.user.findUnique.mockResolvedValue(callerWithDetails);
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
        s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
        s3Service.sha256OfObject.mockResolvedValue(sameBytes);
        prisma.photo.updateMany.mockResolvedValue({ count: 1 });
        prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
        // After the reads `inEvent` queues: which of the kept photos the caller can open. All of them, by default.
        canOpen(() => true);
      });

      /** Answers the lookup of the kept photos the caller can open, which asks by id and the visibility filter. */
      const canOpen = (opens: (id: string) => boolean) =>
        prisma.photo.findMany.mockImplementation((({ where }: { where: { AND: [{ id: { in: string[] } }, object] } }) =>
          Promise.resolve(where.AND[0].id.in.filter(opens).map((id) => ({ id })))) as never);

      /**
       * The caller's slots in this request, the same rows as they are under
       * the lock (`current`, unless a test says they changed meanwhile), then
       * the READY photos with their hashes.
       */
      const inEvent = (batch: Photo[], ready: { id: string; sha256: string | null }[], current: Photo[] = batch) =>
        prisma.photo.findMany
          .mockResolvedValueOnce(batch)
          .mockResolvedValueOnce(current)
          .mockResolvedValueOnce(ready as unknown as Photo[]);

      it("answers DUPLICATE with the photo in the event, and removes the upload and its slot", async () => {
        inEvent([buildPhoto(photoId)], [{ id: existingPhotoId, sha256: sameBytes }]);

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "DUPLICATE", existingPhotoId }]);
        // Only the caller's READY photos in this event, by the batch's hashes, oldest first.
        expect(prisma.photo.findMany).toHaveBeenNthCalledWith(3, {
          where: { eventId, addedById: callerId, status: "READY", sha256: { in: [sameBytes] } },
          select: { id: true, sha256: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), `photo-copies:${eventId}:${callerId}`);
        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
        // The slot goes in the READY transaction, which returns its storage and settles
        // that no confirm can make it READY; then the object and its renditions.
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId, status: "PENDING" } });
        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(buildPhotoS3Key(eventId, photoId)));
        expect(prisma.photo.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
          s3Service.deleteObjects.mock.invocationCallOrder[0],
        );
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "photo.upload_refused.duplicate",
            eventId,
            callerId,
            duplicates: 1,
            released: 1,
            audit: true,
          }),
          expect.any(String),
        );
      });

      it("keeps the first of identical files in one request, by request order", async () => {
        inEvent([buildPhoto(otherPhotoId), buildPhoto(photoId)], []);
        // The first id's HEAD answers last, so it is verified after the second.
        s3Service.headObject.mockImplementation(async (key: string) => {
          if (key.endsWith(photoId)) await new Promise((resolve) => setTimeout(resolve, 5));
          return { exists: true, contentType: "image/jpeg", sizeBytes: 1024 };
        });

        const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        expect(results).toEqual([
          { photoId, status: "READY" },
          { photoId: otherPhotoId, status: "DUPLICATE", existingPhotoId: photoId },
        ]);
        expect(prisma.photo.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.photo.updateMany).toHaveBeenCalledWith({
          where: { id: photoId, status: "PENDING" },
          data: { status: "READY", sha256: sameBytes },
        });
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: otherPhotoId, status: "PENDING" } });
      });

      it("points a later copy at the oldest photo in the event when several share the bytes", async () => {
        inEvent(
          [buildPhoto(photoId)],
          [
            { id: existingPhotoId, sha256: sameBytes },
            { id: "ffffffff-ffff-ffff-ffff-ffffffffffff", sha256: sameBytes },
          ],
        );

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "DUPLICATE", existingPhotoId }]);
      });

      it("lets photos with other bytes through in the same request", async () => {
        inEvent([buildPhoto(photoId), buildPhoto(otherPhotoId)], [{ id: existingPhotoId, sha256: sameBytes }]);
        s3Service.sha256OfObject.mockImplementation((key: string) =>
          Promise.resolve(key.endsWith(photoId) ? sameBytes : hashOf(key)),
        );

        const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        expect(results).toEqual([
          { photoId, status: "DUPLICATE", existingPhotoId },
          { photoId: otherPhotoId, status: "READY" },
        ]);
        expect(prisma.photo.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.photo.updateMany).toHaveBeenCalledWith({
          where: { id: otherPhotoId, status: "PENDING" },
          data: { status: "READY", sha256: hashOf(buildPhotoS3Key(eventId, otherPhotoId)) },
        });
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "photo.uploads_confirmed", confirmedCount: 1 }),
          expect.any(String),
        );
      });

      it("keeps a photo of the request that a concurrent confirm already made READY", async () => {
        inEvent(
          [buildPhoto(photoId)],
          [{ id: photoId, sha256: sameBytes }],
          [buildPhoto(photoId, { status: "READY" })],
        );

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "READY" }]);
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      });

      it("never discards a photo a concurrent confirm made READY without a hash, though its bytes are in the event", async () => {
        // The other confirm couldn't hash it, so the event's lookup by hash finds only the older photo.
        inEvent(
          [buildPhoto(photoId)],
          [{ id: existingPhotoId, sha256: sameBytes }],
          [buildPhoto(photoId, { status: "READY" })],
        );

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "READY" }]);
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("promotes the next pick when the first of identical files was cancelled meanwhile", async () => {
        // The first id's slot is gone by the time the lock is held.
        inEvent([buildPhoto(photoId), buildPhoto(otherPhotoId)], [], [buildPhoto(otherPhotoId)]);

        const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        expect(results).toEqual([
          { photoId, status: "NOT_FOUND" },
          { photoId: otherPhotoId, status: "READY" },
        ]);
        expect(prisma.photo.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.photo.updateMany).toHaveBeenCalledWith({
          where: { id: otherPhotoId, status: "PENDING" },
          data: { status: "READY", sha256: sameBytes },
        });
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it("promotes the next pick when the first one's slot goes between the check and the flip", async () => {
        inEvent([buildPhoto(photoId), buildPhoto(otherPhotoId)], []);
        prisma.photo.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });

        const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        expect(results).toEqual([
          { photoId, status: "NOT_FOUND" },
          { photoId: otherPhotoId, status: "READY" },
        ]);
        expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      });

      it("lets a photo without a hash through, under the same lock", async () => {
        prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
        s3Service.sha256OfObject.mockRejectedValue(new Error("timeout"));

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "READY" }]);
        // The lock is taken whether or not anything was hashed; the event isn't searched without a hash.
        expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), `photo-copies:${eventId}:${callerId}`);
        expect(prisma.photo.findMany).toHaveBeenCalledTimes(2);
        expect(prisma.photo.updateMany).toHaveBeenCalledWith({
          where: { id: photoId, status: "PENDING" },
          data: { status: "READY", sha256: null },
        });
      });

      it("says so when the copy's object can't be deleted: its slot is already released", async () => {
        inEvent([buildPhoto(photoId)], [{ id: existingPhotoId, sha256: sameBytes }]);
        s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));

        const results = await service.confirmUploads(eventId, callerId, [photoId]);

        expect(results).toEqual([{ photoId, status: "DUPLICATE", existingPhotoId }]);
        expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId, status: "PENDING" } });
        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: "photo.upload_refused.object_retained", photoId, eventId, callerId }),
          expect.any(String),
        );
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "photo.upload_refused.duplicate", duplicates: 1, objectsRetained: 1 }),
          expect.any(String),
        );
      });

      it("refuses the bytes of a removed image before looking for copies", async () => {
        inEvent([buildPhoto(photoId)], [{ id: existingPhotoId, sha256: sameBytes }]);
        identicalCopiesService.findRemovedImages.mockResolvedValue(new Map([[sameBytes, "report-1"]]));

        await expect(service.confirmUploads(eventId, callerId, [photoId])).rejects.toMatchObject({
          response: { code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" },
        });
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(prisma.photo.findMany).toHaveBeenCalledTimes(1);
      });

      it("asks once which kept photos the caller can open, whatever the number of copies", async () => {
        const otherExistingId = "ffffffff-ffff-ffff-ffff-ffffffffffff";
        inEvent(
          [buildPhoto(photoId), buildPhoto(otherPhotoId)],
          [
            { id: existingPhotoId, sha256: sameBytes },
            { id: otherExistingId, sha256: hashOf("other") },
          ],
        );
        s3Service.sha256OfObject.mockImplementation((key: string) =>
          Promise.resolve(key.endsWith(photoId) ? sameBytes : hashOf("other")),
        );
        canOpen((id) => id === otherExistingId);

        const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

        // Only the hidden one goes unnamed.
        expect(results).toEqual([
          { photoId, status: "DUPLICATE" },
          { photoId: otherPhotoId, status: "DUPLICATE", existingPhotoId: otherExistingId },
        ]);
        expect(photoVisibilityService.whereVisibleTo).toHaveBeenCalledTimes(1);
        expect(photoVisibilityService.whereVisibleTo).toHaveBeenCalledWith(
          callerId,
          expect.objectContaining({ id: eventId }),
        );
        expect(prisma.photo.findMany).toHaveBeenCalledTimes(4);
        expect(prisma.photo.findMany).toHaveBeenLastCalledWith({
          where: { AND: [{ id: { in: [existingPhotoId, otherExistingId] } }, visibilityWhere] },
          select: { id: true },
        });
      });

      it("does not look at visibility when the confirm has no copies", async () => {
        inEvent([buildPhoto(photoId)], []);

        await expect(service.confirmUploads(eventId, callerId, [photoId])).resolves.toEqual([
          { photoId, status: "READY" },
        ]);

        expect(photoVisibilityService.whereVisibleTo).not.toHaveBeenCalled();
        expect(prisma.photo.findMany).toHaveBeenCalledTimes(3);
      });

      it("has the copy's file deleted before it looks at visibility, so a failed lookup leaves nothing behind", async () => {
        inEvent([buildPhoto(photoId)], [{ id: existingPhotoId, sha256: sameBytes }]);
        const lookupFailure = new Error("db down");
        photoVisibilityService.whereVisibleTo.mockRejectedValue(lookupFailure);

        await expect(service.confirmUploads(eventId, callerId, [photoId])).rejects.toBe(lookupFailure);

        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(buildPhotoS3Key(eventId, photoId)));
        // The second look for removed images ran too.
        expect(identicalCopiesService.findRemovedImages).toHaveBeenCalledTimes(2);
      });

      it.each(["NUDITY_OR_SEXUAL", "VIOLENCE"])(
        "answers DUPLICATE without naming a kept copy that another member's %s report hides from its uploader",
        async (reason) => {
          const severeReport = {
            status: "OPEN",
            reason,
            reporterId: "22222222-2222-2222-2222-222222222222",
          };
          // The caller's first copy, hidden from them by another member's open severe report, and the new upload.
          const table = [
            {
              ...buildPhoto(existingPhotoId, { status: "READY", sha256: sameBytes }),
              reports: [severeReport],
              addedBy: { id: callerId, blocksReceived: [], blocksInitiated: [] },
            },
            { ...buildPhoto(photoId), reports: [], addedBy: { id: callerId, blocksReceived: [], blocksInitiated: [] } },
          ];
          // Every photo read is served from the table, applying its where as Postgres would.
          const rowsMatching = (where: object | undefined) =>
            table.filter((row) => !where || prismaQuery(where as never)(row as never));
          prisma.photo.findMany.mockImplementation(((args: { where?: object }) =>
            Promise.resolve(rowsMatching(args.where))) as never);
          // The visibility rules, as they stand for a participant: the severe report hides the first copy.
          photoVisibilityService.whereVisibleTo.mockResolvedValue({
            reports: { none: { status: "OPEN", reason: { in: ["NUDITY_OR_SEXUAL", "VIOLENCE"] } } },
          });

          const results = await service.confirmUploads(eventId, callerId, [photoId]);

          // Nothing in the answer says that the first copy was reported, or that it is hidden.
          expect(results).toEqual([{ photoId, status: "DUPLICATE" }]);
          // The copy is still discarded: it never comes back under an id the report doesn't cover.
          expect(prisma.photo.updateMany).not.toHaveBeenCalled();
          expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: photoId, status: "PENDING" } });
          expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(buildPhotoS3Key(eventId, photoId)));
        },
      );
    });

    it("touches no rows beyond the READY flip when every photo verifies", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      await service.confirmUploads(eventId, callerId, [photoId]);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("deduplicates repeated photo ids in the request", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId)]);
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const results = await service.confirmUploads(eventId, callerId, [photoId, photoId]);

      expect(results).toEqual([{ photoId, status: "READY" }]);
      expect(s3Service.headObject).toHaveBeenCalledTimes(1);
    });

    it("refuses a member who has not completed onboarding with the bare 403, not VIEWER_CANNOT_UPLOAD", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);

      const error: unknown = await service
        .confirmUploads(eventId, callerId, [photoId])
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error).not.toBeInstanceOf(ApiException);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
      expect(s3Service.headObject).not.toHaveBeenCalled();
    });

    it("still returns the verdicts when releasing MISSING and MISMATCHED slots fails, logging for the sweeper", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto(photoId), buildPhoto(otherPhotoId)]);
      s3Service.headObject.mockImplementation((key: string) =>
        Promise.resolve(
          key.endsWith(photoId) ? { exists: false } : { exists: true, contentType: "image/jpeg", sizeBytes: 999 },
        ),
      );
      prisma.photo.deleteMany.mockRejectedValue(new Error("db down"));

      const results = await service.confirmUploads(eventId, callerId, [photoId, otherPhotoId]);

      expect(results).toEqual([
        { photoId, status: "MISSING" },
        { photoId: otherPhotoId, status: "MISMATCHED" },
      ]);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(photoId, otherPhotoId));
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "photo.upload_slots.rejected",
          eventId,
          callerId,
          photoIds: [photoId, otherPhotoId],
        }),
        expect.stringContaining("sweeper"),
      );
    });

    it("leaves MISSING and MISMATCHED slots for the sweeper when a removed image refuses the batch with 422", async () => {
      const missingPhotoId = otherPhotoId;
      const mismatchedPhotoId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
      const refusedKey = buildPhotoS3Key(eventId, photoId);
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("PARTICIPANT")]) as never);
      prisma.photo.findMany.mockResolvedValue([
        buildPhoto(photoId),
        buildPhoto(missingPhotoId),
        buildPhoto(mismatchedPhotoId),
      ]);
      s3Service.headObject.mockImplementation((key: string) => {
        if (key.endsWith(missingPhotoId)) return Promise.resolve({ exists: false });
        if (key.endsWith(mismatchedPhotoId))
          return Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 999 });
        return Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
      });
      identicalCopiesService.findRemovedImages.mockResolvedValue(new Map([[hashOf(refusedKey), "report-1"]]));

      await expect(
        service.confirmUploads(eventId, callerId, [photoId, missingPhotoId, mismatchedPhotoId]),
      ).rejects.toMatchObject({ response: { code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" } });

      // Only the refused upload goes; the rejected slots and the mismatched object wait for the sweeper.
      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(refusedKey));
      expect(prisma.photo.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith(releaseOf(photoId));
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("listPhotos", () => {
    const readyPhotos = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        buildPhoto(`dddddddd-dddd-dddd-dddd-${String(index).padStart(12, "0")}`, { status: "READY" }),
      );

    it("throws NotFoundException when the event does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.listPhotos(eventId, callerId, {})).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller is not a member of the event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]) as never);

      await expect(service.listPhotos(eventId, callerId, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("returns photos with presigned download URLs for a viewer", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      const photos = readyPhotos(2);
      prisma.photo.findMany.mockResolvedValue(photos);

      const page = await service.listPhotos(eventId, callerId, {});

      expect(page.items).toEqual(
        photos.map((photo) => ({
          ...photo,
          url: "https://signed-get",
          thumbnailUrl: "https://signed-thumb",
          displayUrl: "https://signed-display",
        })),
      );
      expect(page.nextCursor).toBeNull();
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith({
        key: photos[0].s3Key,
        expiresInSeconds: 900,
      });
    });

    it("signs the original and both copies for a legacy key without checking S3 existence", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      const original = `photos/${eventId}/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb`;
      prisma.photo.findMany.mockResolvedValue([
        buildPhoto("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", { status: "READY", s3Key: original }),
      ]);
      const page = await service.listPhotos(eventId, callerId, {});
      expect(page.items[0].thumbnailUrl).toBe("https://signed-thumb");
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith({
        key: `derived/${original}/thumb.webp`,
        expiresInSeconds: 900,
      });
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith({
        key: `derived/${original}/large.jpg`,
        expiresInSeconds: 900,
      });
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledTimes(3);
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(prisma.photo.findMany).toHaveBeenCalledTimes(1);
    });

    it.each(["image/heic", "image/heif"])(
      "gives no display link for %s, which never gets a copy",
      async (contentType) => {
        prisma.user.findUnique.mockResolvedValue(callerWithDetails);
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
        prisma.photo.findMany.mockResolvedValue([
          buildPhoto("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", { status: "READY", contentType }),
        ]);

        const page = await service.listPhotos(eventId, callerId, {});

        expect(page.items[0]).toMatchObject({ url: "https://signed-get", displayUrl: null });
        expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalledWith(
          expect.objectContaining({ key: expect.stringMatching(/large\.jpg$/) as string }),
        );
        expect(s3Service.headObject).not.toHaveBeenCalled();
      },
    );

    it("queries only READY photos newest first with the default page size", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);

      await service.listPhotos(eventId, callerId, {});

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ eventId, status: "READY" }, expect.anything(), visibilityWhere] },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 51,
        }),
      );
    });

    it("narrows READY photos to one uploader when addedById has a single id", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const uploaderId = "22222222-2222-2222-2222-222222222222";

      await service.listPhotos(eventId, callerId, { addedById: [uploaderId] });

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ eventId, status: "READY", addedById: uploaderId }, expect.anything(), visibilityWhere],
          },
        }),
      );
    });

    it("narrows READY photos to several uploaders when addedById has many ids", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const uploaders = ["22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333"];

      await service.listPhotos(eventId, callerId, { addedById: uploaders });

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ eventId, status: "READY", addedById: { in: uploaders } }, expect.anything(), visibilityWhere],
          },
        }),
      );
    });

    it("narrows READY photos by inclusive upload-time bounds", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const createdAfter = "2026-11-01T00:00:00.000Z";
      const createdBefore = "2026-11-02T23:59:59.999Z";

      await service.listPhotos(eventId, callerId, { createdAfter, createdBefore });

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                eventId,
                status: "READY",
                createdAt: { gte: new Date(createdAfter), lte: new Date(createdBefore) },
              },
              expect.anything(),
              visibilityWhere,
            ],
          },
        }),
      );
    });

    it("combines uploader and upload-time filters", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const uploaderId = "22222222-2222-2222-2222-222222222222";
      const createdAfter = "2026-11-01T00:00:00.000Z";

      await service.listPhotos(eventId, callerId, {
        addedById: [uploaderId],
        createdAfter,
      });

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                eventId,
                status: "READY",
                addedById: uploaderId,
                createdAt: { gte: new Date(createdAfter) },
              },
              expect.anything(),
              visibilityWhere,
            ],
          },
        }),
      );
    });

    it("narrows the page to the photos visible to the caller in that event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      const loadedEvent = eventWithAccess([callerAccess("VIEWER")]);
      prisma.event.findUnique.mockResolvedValue(loadedEvent as never);
      prisma.photo.findMany.mockResolvedValue([]);

      await service.listPhotos(eventId, callerId, {});

      // The member count the hide threshold needs arrives with the event row.
      expect(prisma.event.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({ _count: { select: { eventAccesses: true } } }) as unknown,
        }),
      );
      expect(photoVisibilityService.whereVisibleTo).toHaveBeenCalledWith(callerId, loadedEvent);
    });

    it("returns a nextCursor when more photos exist and trims the page to the limit", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      const photos = readyPhotos(3);
      prisma.photo.findMany.mockResolvedValue(photos);

      const page = await service.listPhotos(eventId, callerId, { limit: 2 });

      expect(page.items).toHaveLength(2);
      // The cursor is the keyset of the last item on the page, not its id.
      expect(page.nextCursor).toBe(encodeKeysetCursor(photos[1]));
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledTimes(6);
    });

    it("applies the cursor as a (createdAt, id) keyset filter rather than a Prisma cursor", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const last = { createdAt: new Date("2026-06-10T12:00:00.500Z"), id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee" };

      await service.listPhotos(eventId, callerId, { cursor: encodeKeysetCursor(last), limit: 10 });

      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { eventId, status: "READY" },
              expect.anything(),
              visibilityWhere,
              { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] },
            ],
          },
          take: 11,
        }),
      );
      // No Prisma cursor: the page must not depend on the cursor row still existing.
      const [args] = prisma.photo.findMany.mock.calls[0];
      expect(args).not.toHaveProperty("cursor");
      expect(args).not.toHaveProperty("skip");
    });

    it("rejects a malformed cursor with 400 before querying", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);

      await expect(service.listPhotos(eventId, callerId, { cursor: "not-a-cursor" })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("denies access when the caller has not completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([callerAccess("VIEWER")]) as never);

      await expect(service.listPhotos(eventId, callerId, {})).rejects.toThrow(ForbiddenException);
    });
  });

  describe("findOne", () => {
    const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

    const photoWithEvent = (access: EventAccess[], overrides: Partial<Photo> = {}) => ({
      ...buildPhoto(photoId, { status: "READY", ...overrides }),
      event: eventWithAccess(access),
    });

    it("throws NotFoundException when the photo does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(null);

      await expect(service.findOne(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws NotFoundException when the event was deleted before it was read with its photo", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue({ ...photoWithEvent([]), event: null } as never);

      await expect(service.findOne(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws NotFoundException, as the list would omit it, when the photo is not visible to the caller", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      const photo = photoWithEvent([callerAccess("VIEWER")]);
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      photoVisibilityService.isVisibleTo.mockResolvedValue(false);

      await expect(service.findOne(photoId, callerId)).rejects.toThrow(
        RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Photo", "ID", photoId),
      );
      expect(photoVisibilityService.isVisibleTo).toHaveBeenCalledWith(photoId, callerId, photo.event);
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("answers a non-member with 403 before visibility is even considered", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([]) as never);
      photoVisibilityService.isVisibleTo.mockResolvedValue(false);

      await expect(service.findOne(photoId, callerId)).rejects.toBeInstanceOf(ForbiddenException);
      expect(photoVisibilityService.isVisibleTo).not.toHaveBeenCalled();
    });

    it("throws NotFoundException for photos that are not READY", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("ORGANIZER")], {
          status: "PENDING",
        }) as never,
      );

      await expect(service.findOne(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("throws ForbiddenException when the caller is not a member of the event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([]) as never);

      await expect(service.findOne(photoId, callerId)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("refuses a member who has not completed onboarding with the bare 403", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("VIEWER")]) as never);

      const error: unknown = await service.findOne(photoId, callerId).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error).not.toBeInstanceOf(ApiException);
      expect(photoVisibilityService.isVisibleTo).not.toHaveBeenCalled();
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns the photo with a presigned download URL for a viewer", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("VIEWER")]) as never);

      const result = await service.findOne(photoId, callerId);

      expect(result).toEqual({
        ...buildPhoto(photoId, { status: "READY" }),
        url: "https://signed-get",
        thumbnailUrl: "https://signed-thumb",
        displayUrl: "https://signed-display",
      });
      expect(result).not.toHaveProperty("event");
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith({
        key: buildPhotoS3Key(eventId, photoId),
        expiresInSeconds: 900,
      });
    });
  });

  describe("deletePhoto", () => {
    const photoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    // What Prisma throws when a delete targets a row that is already gone.
    const recordNotFound = () =>
      new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", {
        code: "P2025",
        clientVersion: "7.8.0",
      });

    const photoWithEvent = (access: EventAccess[], overrides: Partial<Photo> = {}) => ({
      ...buildPhoto(photoId, { status: "READY", ...overrides }),
      event: { ...event, eventAccesses: access },
    });

    beforeEach(() => {
      // The row and its reports go in one interactive transaction, against the same mock client.
      prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
      // The event, read again under its lock before someone else's photo goes.
      prisma.$queryRaw.mockResolvedValue([event]);
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      // One minor report with the organizers, by someone else.
      prisma.report.findMany.mockResolvedValue([
        {
          id: "r-1",
          photoId,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: "33333333-3333-3333-3333-333333333333",
          reportedUserId: callerId,
        },
      ] as never);
    });

    it("throws NotFoundException when the photo does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(null);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("throws NotFoundException when the event was deleted before it was read with its photo", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue({ ...photoWithEvent([]), event: null } as never);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("throws ForbiddenException when a participant deletes someone else's photo", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("PARTICIPANT")], {
          addedById: "22222222-2222-2222-2222-222222222222",
        }) as never,
      );

      await expect(service.deletePhoto(photoId, callerId)).rejects.toMatchObject({
        response: { code: "ORGANIZER_ONLY" },
      });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("lets an organizer delete any photo, removing the S3 object before the row", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("ORGANIZER")], {
          addedById: "22222222-2222-2222-2222-222222222222",
        }) as never,
      );

      await service.deletePhoto(photoId, callerId);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withDerivatives(buildPhotoS3Key(eventId, photoId)));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
      expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.delete.mock.invocationCallOrder[0],
      );
    });

    describe("a photo the caller can't see", () => {
      const othersPhoto = (level: "PARTICIPANT" | "ORGANIZER", overrides: Partial<Photo> = {}) =>
        photoWithEvent([callerAccess(level)], {
          addedById: "22222222-2222-2222-2222-222222222222",
          ...overrides,
        });

      beforeEach(() => prisma.user.findUnique.mockResolvedValue(callerWithDetails));

      it.each(["PARTICIPANT", "ORGANIZER"] as const)(
        "reads as unknown to a member (%s) when it is hidden from them, and stays",
        async (level) => {
          const photo = othersPhoto(level);
          prisma.photo.findUnique.mockResolvedValue(photo as never);
          photoVisibilityService.isVisibleTo.mockResolvedValue(false);

          await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);

          expect(photoVisibilityService.isVisibleTo).toHaveBeenCalledWith(photoId, callerId, photo.event);
          expect(s3Service.deleteObjects).not.toHaveBeenCalled();
          expect(prisma.photo.delete).not.toHaveBeenCalled();
        },
      );

      it("reads as unknown to an organizer until its upload is confirmed", async () => {
        prisma.photo.findUnique.mockResolvedValue(othersPhoto("ORGANIZER", { status: "PENDING" }) as never);

        await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.photo.delete).not.toHaveBeenCalled();
      });

      it("can still be deleted by whoever uploaded it", async () => {
        prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("PARTICIPANT")]) as never);
        photoVisibilityService.isVisibleTo.mockResolvedValue(false);

        await service.deletePhoto(photoId, callerId);

        expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
      });
    });

    it("refuses an organizer when the event was suspended since it was read, deleting nothing", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("ORGANIZER")], { addedById: "22222222-2222-2222-2222-222222222222" }) as never,
      );
      prisma.$queryRaw.mockResolvedValue([{ suspendedAt: new Date(), underReviewAt: null }]);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toMatchObject({
        response: { code: "EVENT_SUSPENDED" },
      });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("reads as unknown to an organizer when the gallery closed since it was read, deleting nothing", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("ORGANIZER")], { addedById: "22222222-2222-2222-2222-222222222222" }) as never,
      );
      prisma.$queryRaw.mockResolvedValue([{ ...event, galleryClosesAt: new Date(Date.now() - 1000) }]);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("lets an uploader delete their own photo", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("PARTICIPANT")]) as never);

      await service.deletePhoto(photoId, callerId);

      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
    });

    it.each([
      ["suspended", { suspendedAt: new Date() }, "EVENT_SUSPENDED"],
      ["under review", { underReviewAt: new Date() }, "EVENT_UNDER_REVIEW"],
      ["suspended and under review", { suspendedAt: new Date(), underReviewAt: new Date() }, "EVENT_SUSPENDED"],
    ])("refuses an organizer deleting someone else's photo in a %s event", async (_state, eventState, code) => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue({
        ...photoWithEvent([callerAccess("ORGANIZER")], { addedById: "22222222-2222-2222-2222-222222222222" }),
        event: { ...event, ...eventState, eventAccesses: [callerAccess("ORGANIZER")] },
      } as never);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toMatchObject({ response: { code } });
      expect(evidenceService.preserveBeforeDelete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it.each([
      ["suspended", { suspendedAt: new Date() }],
      ["under review", { underReviewAt: new Date() }],
    ])(
      "lets an uploader delete their own photo in a %s event, through the evidence copy",
      async (_state, eventState) => {
        prisma.user.findUnique.mockResolvedValue(callerWithDetails);
        prisma.photo.findUnique.mockResolvedValue({
          ...photoWithEvent([callerAccess("PARTICIPANT")]),
          event: { ...event, ...eventState, eventAccesses: [callerAccess("PARTICIPANT")] },
        } as never);

        await service.deletePhoto(photoId, callerId);

        expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([buildPhotoS3Key(eventId, photoId)]);
        expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
      },
    );

    it("closes the photo's OPEN reports as TARGET_GONE when its uploader deletes it, and audits how many", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      prisma.report.updateMany.mockResolvedValue({ count: 2 });

      await service.deletePhoto(photoId, callerId);

      expect(prisma.report.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["r-1"] }, status: "OPEN" },
        data: {
          status: "TARGET_GONE",
          closedReason: "PHOTO_DELETED",
          closedByRole: "SUBJECT",
          resolvedById: callerId,
          resolvedAt: expect.any(Date) as unknown,
        },
      });
      // Before the row: its delete sets the reports' photoId to null.
      expect(prisma.report.findMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.delete.mock.invocationCallOrder[0],
      );
      expect(prisma.report.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.photo.delete.mock.invocationCallOrder[0],
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "photo.deleted", uploaderId: callerId, closedReports: 2, audit: true }),
        "Photo deleted",
      );
    });

    it("closes the photo's OPEN reports as ACTIONED, PHOTO_REMOVED when an organizer deletes someone else's photo", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("ORGANIZER")], { addedById: "99999999-9999-9999-9999-999999999999" }) as never,
      );
      prisma.report.updateMany.mockResolvedValue({ count: 1 });
      prisma.report.findMany.mockResolvedValue([
        {
          id: "r-1",
          photoId,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: "33333333-3333-3333-3333-333333333333",
          reportedUserId: "99999999-9999-9999-9999-999999999999",
        },
      ] as never);

      await service.deletePhoto(photoId, callerId);

      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "ACTIONED",
            closedReason: "PHOTO_REMOVED",
            closedByRole: "ORGANIZER",
          }) as unknown,
        }),
      );
    });

    it("keeps the row when the S3 delete fails so the operation can be retried", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(Error);
      expect(prisma.photo.delete).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
    });

    it("keeps the row when S3 refuses the original, even though its derived copies went", async () => {
      const original = buildPhotoS3Key(eventId, photoId);
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      s3Service.deleteObjects.mockResolvedValueOnce({
        deleted: withDerivatives(original).slice(1),
        failed: [{ key: original, code: "AccessDenied" }],
      });

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(Error);
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("deletes the row when only a derived copy is refused, leaving it to the backstops", async () => {
      const original = buildPhotoS3Key(eventId, photoId);
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      s3Service.deleteObjects.mockResolvedValueOnce({
        deleted: [original, `derived/${original}/large.jpg`],
        failed: [{ key: `derived/${original}/thumb.webp`, code: "InternalError" }],
      });

      await service.deletePhoto(photoId, callerId);

      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
    });

    it("keeps a reported photo's object and its derived copies when its evidence copy fails, and deletes the row all the same", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      evidenceService.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: ["k"] });

      await service.deletePhoto(photoId, callerId);

      expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([buildPhotoS3Key(eventId, photoId)]);
      // Neither the original nor its renditions: the evidence job deletes all three once the copy is made.
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: photoId } });
    });

    it("returns 404 NOT_FOUND, not 500, when a concurrent delete removed the row first", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      prisma.photo.delete.mockRejectedValue(recordNotFound());

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("still fails with the database error when the delete fails for another reason", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      const failure = new Error("connection reset");
      prisma.photo.delete.mockRejectedValue(failure);

      await expect(service.deletePhoto(photoId, callerId)).rejects.toBe(failure);
    });

    it("returns 403 EVENT_SUSPENDED when an organizer deletes an ex-account's photo in a suspended event", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue({
        ...photoWithEvent([callerAccess("ORGANIZER")], { addedById: null }),
        event: { ...event, suspendedAt: new Date(), eventAccesses: [callerAccess("ORGANIZER")] },
      } as never);

      // A photo whose uploader is gone is never the caller's own, so the suspension applies.
      await expect(service.deletePhoto(photoId, callerId)).rejects.toMatchObject({
        response: { code: "EVENT_SUSPENDED" },
      });
      expect(evidenceService.preserveBeforeDelete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("refuses a not-onboarded member deleting someone else's photo with the bare 403, not ORGANIZER_ONLY", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.photo.findUnique.mockResolvedValue(
        photoWithEvent([callerAccess("PARTICIPANT")], { addedById: "22222222-2222-2222-2222-222222222222" }) as never,
      );

      const error: unknown = await service.deletePhoto(photoId, callerId).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error).not.toBeInstanceOf(ApiException);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    it("returns 500 INTERNAL_ERROR and keeps the row when the evidence lookup itself fails", async () => {
      const lookupFailure = new Error("evidence lookup failed");
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);
      prisma.photo.findUnique.mockResolvedValue(photoWithEvent([callerAccess("ORGANIZER")]) as never);
      evidenceService.preserveBeforeDelete.mockRejectedValue(lookupFailure);

      // Not an HttpException, so the global filter answers 500 INTERNAL_ERROR.
      await expect(service.deletePhoto(photoId, callerId)).rejects.toBe(lookupFailure);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.report.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });
  });
});
