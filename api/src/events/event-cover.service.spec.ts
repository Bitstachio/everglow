import { ForbiddenException, InternalServerErrorException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { Event, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { ApiException } from "src/common/errors/api.exception";
import { ImageUploadService } from "src/images/image-upload.service";
import {
  buildImageS3Key,
  IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS,
  MAX_IMAGE_SIZE_BYTES,
} from "src/images/images.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { EventCoverService } from "./event-cover.service";
import { EVENT_COVER_S3_KEY_PREFIX } from "./events.constants";
import { EventsService } from "./events.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";

// The real ImageUploadService runs against a stubbed S3Service: what matters
// here is the cover flow end to end (authorization first, key derivation,
// verification, ordering, the conditional row write). Who may update an event
// is EventsService.getUpdatable's business and is covered with it.
describe("EventCoverService", () => {
  let evidenceService: EvidenceServiceMock;
  let service: EventCoverService;
  let prisma: DeepMockProxy<PrismaClient>;
  let eventsService: { getUpdatable: jest.Mock; findOne: jest.Mock };
  let s3Service: {
    getPresignedUploadUrl: jest.Mock;
    getPresignedDownloadUrl: jest.Mock;
    headObject: jest.Mock;
    deleteObject: jest.Mock;
    deleteObjects: jest.Mock;
    sha256OfObject: jest.Mock;
  };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };

  const eventId = "66666666-6666-6666-6666-666666666666";
  const callerId = "11111111-1111-1111-1111-111111111111";
  const uploadId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const previousUploadId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const coverKey = buildImageS3Key(EVENT_COVER_S3_KEY_PREFIX, eventId, uploadId);
  const previousCoverKey = buildImageS3Key(EVENT_COVER_S3_KEY_PREFIX, eventId, previousUploadId);
  const sha256 = "ab".repeat(32);
  const now = new Date("2026-06-10T12:00:00.000Z");

  const eventWithCover = (coverS3Key: string | null): Event => ({
    id: eventId,
    title: "Summer BBQ",
    description: null,
    date: new Date("2026-09-15T18:00:00.000Z"),
    timezone: "UTC",
    creatorId: callerId,
    invitationUrl: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    coverS3Key,
    coverSha256: null,
    coverUpdatedById: coverS3Key ? callerId : null,
    underReviewAt: null,
    suspendedAt: null,
    planId: "f0000000-0000-4000-8000-000000000001",
    bonusStorageBytes: 0n,
    galleryWindowDays: null,
    galleryOpensAt: new Date("2026-09-15T18:00:00.000Z"),
    galleryClosesAt: null,
    galleryClosedAt: null,
    galleryEmptiedAt: null,
    deactivatedAt: null,
    deactivatedById: null,
    createdAt: now,
    updatedAt: now,
  });

  const uploadedObject = (overrides: Record<string, unknown> = {}) => ({
    exists: true,
    contentType: "image/jpeg",
    sizeBytes: 2048,
    lastModified: new Date(),
    ...overrides,
  });

  const notAnOrganizer = new ForbiddenException();

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    prisma.event.updateMany.mockResolvedValue({ count: 1 });
    eventsService = {
      getUpdatable: jest.fn().mockResolvedValue(eventWithCover(null)),
      findOne: jest.fn().mockResolvedValue(eventWithCover(coverKey)),
    };
    s3Service = {
      getPresignedUploadUrl: jest.fn().mockResolvedValue("https://s3.example/put?sig=1"),
      getPresignedDownloadUrl: jest.fn().mockResolvedValue("https://s3.example/get?sig=1"),
      headObject: jest.fn().mockResolvedValue(uploadedObject()),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
      sha256OfObject: jest.fn().mockResolvedValue(sha256),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    evidenceService = buildEvidenceServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventCoverService,
        ImageUploadService,
        PhotoPurgeService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventsService, useValue: eventsService },
        { provide: S3Service, useValue: s3Service },
        { provide: EvidenceService, useValue: evidenceService },
        { provide: IdenticalCopiesService, useValue: { findRemovedImages: () => Promise.resolve(new Map()) } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(EventCoverService);
  });

  describe("createUpload", () => {
    it("mints an upload under event-covers/{eventId}/ for a caller who may update the event", async () => {
      const result = await service.createUpload(eventId, callerId, { contentType: "image/jpeg", sizeBytes: 2048 });

      expect(eventsService.getUpdatable).toHaveBeenCalledWith(eventId, callerId);
      expect(result.uploadUrl).toBe("https://s3.example/put?sig=1");
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          key: buildImageS3Key(EVENT_COVER_S3_KEY_PREFIX, eventId, result.uploadId),
          contentType: "image/jpeg",
          contentLength: 2048,
        }),
      );
    });

    it("refuses a caller who may not update the event without minting anything", async () => {
      eventsService.getUpdatable.mockRejectedValue(notAnOrganizer);

      await expect(
        service.createUpload(eventId, callerId, { contentType: "image/jpeg", sizeBytes: 2048 }),
      ).rejects.toThrow(notAnOrganizer);

      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("writes nothing to the database: uploads are stateless", async () => {
      await service.createUpload(eventId, callerId, { contentType: "image/jpeg", sizeBytes: 2048 });

      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("confirmUpload", () => {
    it("verifies the event's own key, sets it, and returns the refreshed event", async () => {
      const result = await service.confirmUpload(eventId, callerId, uploadId);

      expect(s3Service.headObject).toHaveBeenCalledWith(coverKey);
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: eventId, coverS3Key: null },
        data: { coverS3Key: coverKey, coverSha256: sha256, coverUpdatedById: callerId },
      });
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(eventsService.findOne).toHaveBeenCalledWith(eventId, callerId);
      expect(result).toEqual(eventWithCover(coverKey));
      expect(logger.info).toHaveBeenCalledWith(
        { event: "event.cover.set", eventId, callerId, uploadId, replaced: false, audit: true },
        "Event cover set",
      );
    });

    it("deletes the replaced cover's object after pointing the row at the new one", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(previousCoverKey));

      await service.confirmUpload(eventId, callerId, uploadId);

      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith([previousCoverKey]);
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: eventId, coverS3Key: previousCoverKey },
        data: { coverS3Key: coverKey, coverSha256: sha256, coverUpdatedById: callerId },
      });
      expect(prisma.event.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.cover.set", replaced: true, audit: true }),
        expect.any(String),
      );
    });

    it("sets the new cover all the same when the old object cannot be deleted", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(previousCoverKey));
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await service.confirmUpload(eventId, callerId, uploadId);

      expect(prisma.event.updateMany).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ replaced: true }), expect.any(String));
    });

    it("is idempotent for the cover that is already set", async () => {
      const current = eventWithCover(coverKey);
      eventsService.getUpdatable.mockResolvedValue(current);

      await expect(service.confirmUpload(eventId, callerId, uploadId)).resolves.toBe(current);

      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("reports 404 when nothing was uploaded", async () => {
      s3Service.headObject.mockResolvedValue({ exists: false });

      await expect(service.confirmUpload(eventId, callerId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_NOT_FOUND", { uploadId }),
      );

      expect(prisma.event.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ["a disallowed content type", { contentType: "image/heic" }],
      ["an oversize object", { sizeBytes: MAX_IMAGE_SIZE_BYTES + 1 }],
    ])("discards %s and keeps the current cover", async (_label, overrides) => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(previousCoverKey));
      s3Service.headObject.mockResolvedValue(uploadedObject(overrides));

      await expect(service.confirmUpload(eventId, callerId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_REJECTED", { uploadId }),
      );

      expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObject).toHaveBeenCalledWith(coverKey);
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
    });

    it("rejects an upload left unconfirmed past the window", async () => {
      const lastModified = new Date(Date.now() - (IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS + 60) * 1000);
      s3Service.headObject.mockResolvedValue(uploadedObject({ lastModified }));

      await expect(service.confirmUpload(eventId, callerId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_EXPIRED", { uploadId }),
      );

      expect(prisma.event.updateMany).not.toHaveBeenCalled();
    });

    it("tells the loser of two racing confirms to retry instead of orphaning the winner's object", async () => {
      prisma.event.updateMany.mockResolvedValue({ count: 0 });
      prisma.event.findUnique.mockResolvedValue({ coverS3Key: "events/other" } as never);

      await expect(service.confirmUpload(eventId, callerId, uploadId)).rejects.toThrow(
        new ApiException("COVER_CHANGED_CONCURRENTLY"),
      );

      expect(logger.info).not.toHaveBeenCalled();
    });

    it("refuses a caller who may not update the event without touching S3", async () => {
      eventsService.getUpdatable.mockRejectedValue(notAnOrganizer);

      await expect(service.confirmUpload(eventId, callerId, uploadId)).rejects.toThrow(notAnOrganizer);

      expect(s3Service.headObject).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("clears the column, then deletes the object", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(coverKey));

      await service.remove(eventId, callerId);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith([coverKey]);
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: eventId, coverS3Key: coverKey },
        data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
      });
      expect(prisma.event.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
      expect(logger.info).toHaveBeenCalledWith(
        { event: "event.cover.removed", eventId, callerId, audit: true },
        "Event cover removed",
      );
    });

    it("removes the cover all the same when its object cannot be deleted", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(coverKey));
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await service.remove(eventId, callerId);

      expect(prisma.event.updateMany).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ failed: 1 }), expect.any(String));
    });

    it("succeeds when another removal cleared the same cover first", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(coverKey));
      prisma.event.updateMany.mockResolvedValue({ count: 0 });
      prisma.event.findUnique.mockResolvedValue({ coverS3Key: null } as never);

      await expect(service.remove(eventId, callerId)).resolves.toBeUndefined();
    });

    it("answers 409 COVER_CHANGED_CONCURRENTLY when another organizer set a new cover meanwhile", async () => {
      eventsService.getUpdatable.mockResolvedValue(eventWithCover(coverKey));
      prisma.event.updateMany.mockResolvedValue({ count: 0 });
      prisma.event.findUnique.mockResolvedValue({ coverS3Key: "events/other" } as never);

      await expect(service.remove(eventId, callerId)).rejects.toThrow(new ApiException("COVER_CHANGED_CONCURRENTLY"));

      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: { id: eventId, coverS3Key: coverKey },
        data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
      });
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("is a silent no-op when there is no cover", async () => {
      await service.remove(eventId, callerId);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("refuses a caller who may not update the event", async () => {
      eventsService.getUpdatable.mockRejectedValue(notAnOrganizer);

      await expect(service.remove(eventId, callerId)).rejects.toThrow(notAnOrganizer);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });
  });

  describe("getCoverUrls of one event", () => {
    const viewerId = "99999999-9999-9999-9999-999999999999";
    const coverUrlOf = async (event: Event) => (await service.getCoverUrls([event], viewerId)).get(event.id);

    beforeEach(() => {
      prisma.report.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([]);
    });

    it("presigns the cover of an event that has one", async () => {
      await expect(coverUrlOf(eventWithCover(coverKey))).resolves.toBe("https://s3.example/get?sig=1");

      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ key: coverKey }));
    });

    it("returns null for an event without a cover, and touches neither S3 nor the database", async () => {
      await expect(coverUrlOf(eventWithCover(null))).resolves.toBeNull();

      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("hides the cover of a suspended event from everyone", async () => {
      await expect(coverUrlOf({ ...eventWithCover(coverKey), suspendedAt: new Date() })).resolves.toBeNull();
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
      expect(prisma.report.findMany).not.toHaveBeenCalled();
    });

    it("hides the cover from a viewer who reported the event", async () => {
      prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: viewerId }] as never);

      await expect(coverUrlOf(eventWithCover(coverKey))).resolves.toBeNull();
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("hides the cover from non-organizers while a report for nudity or violence is open", async () => {
      prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: callerId }] as never);

      await expect(coverUrlOf(eventWithCover(coverKey))).resolves.toBeNull();
      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: {
          eventId: { in: [eventId] },
          targetType: "EVENT",
          status: "OPEN",
          OR: [
            { reporterId: viewerId },
            { reason: { in: ["NUDITY_OR_SEXUAL", "VIOLENCE", "CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] } },
          ],
        },
        select: { eventId: true, reporterId: true, reason: true },
      });
    });

    it("hides it from organizers too while a child-safety or intimate-image report is open", async () => {
      prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: callerId, reason: "CHILD_SAFETY" }] as never);
      prisma.eventAccess.findMany.mockResolvedValue([{ eventId }] as never);

      await expect(coverUrlOf(eventWithCover(coverKey))).resolves.toBeNull();
    });

    it("keeps showing it to organizers after someone else's severe report", async () => {
      prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: callerId, reason: "VIOLENCE" }] as never);
      prisma.eventAccess.findMany.mockResolvedValue([{ eventId }] as never);

      await expect(coverUrlOf(eventWithCover(coverKey))).resolves.toBe("https://s3.example/get?sig=1");
    });
  });

  describe("getCoverUrls", () => {
    it("hides the cover of a suspended event from everyone", async () => {
      const otherId = "77777777-7777-7777-7777-777777777777";
      prisma.report.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([]);

      const urls = await service.getCoverUrls(
        [
          { ...eventWithCover(coverKey), suspendedAt: now },
          { ...eventWithCover(previousCoverKey), id: otherId },
        ],
        callerId,
      );

      expect(urls.get(eventId)).toBeNull();
      expect(urls.get(otherId)).toBe("https://s3.example/get?sig=1");
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledTimes(1);
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(
        expect.objectContaining({ key: previousCoverKey }),
      );
    });

    it("checks reports once for the whole list and hides only the affected covers", async () => {
      const otherId = "77777777-7777-7777-7777-777777777777";
      prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: callerId }] as never);
      prisma.eventAccess.findMany.mockResolvedValue([]);

      const urls = await service.getCoverUrls(
        [
          eventWithCover(coverKey),
          { ...eventWithCover(previousCoverKey), id: otherId },
          { ...eventWithCover(null), id: "none" },
        ],
        "99999999-9999-9999-9999-999999999999",
      );

      expect(prisma.report.findMany).toHaveBeenCalledTimes(1);
      expect(urls.get(eventId)).toBeNull();
      expect(urls.get(otherId)).toBe("https://s3.example/get?sig=1");
      expect(urls.get("none")).toBeNull();
    });
  });

  // Audit lines identify the event, the principal, and the upload; presigned
  // URLs carry a signature and must never reach the logs.
  it("never logs a URL or an S3 key", async () => {
    eventsService.getUpdatable.mockResolvedValue(eventWithCover(previousCoverKey));
    await service.confirmUpload(eventId, callerId, uploadId);
    eventsService.getUpdatable.mockResolvedValue(eventWithCover(coverKey));
    await service.remove(eventId, callerId);

    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).not.toContain("https://");
    expect(logged).not.toContain(EVENT_COVER_S3_KEY_PREFIX);
  });
});
