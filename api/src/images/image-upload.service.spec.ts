import { InternalServerErrorException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { ApiException } from "src/common/errors/api.exception";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { ImageSlot, ImageUploadService, ImageUploadTarget } from "./image-upload.service";
import {
  buildImageS3Key,
  IMAGE_DOWNLOAD_URL_TTL_SECONDS,
  IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS,
  IMAGE_UPLOAD_URL_TTL_SECONDS,
  MAX_IMAGE_SIZE_BYTES,
} from "./images.constants";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";

describe("ImageUploadService", () => {
  let evidenceService: EvidenceServiceMock;
  let service: ImageUploadService;
  let s3Service: {
    getPresignedUploadUrl: jest.Mock;
    getPresignedDownloadUrl: jest.Mock;
    headObject: jest.Mock;
    deleteObject: jest.Mock;
    deleteObjects: jest.Mock;
    sha256OfObject: jest.Mock;
  };
  let identicalCopies: { findRemovedImages: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };

  const ownerId = "11111111-1111-1111-1111-111111111111";
  const uploadId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const previousUploadId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const target: ImageUploadTarget = { prefix: "things/", ownerId };
  const key = buildImageS3Key(target.prefix, ownerId, uploadId);
  const previousKey = buildImageS3Key(target.prefix, ownerId, previousUploadId);
  const sha256 = "ab".repeat(32);
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  const slotWith = (currentKey: string | null): ImageSlot & { save: jest.Mock } => ({
    currentKey,
    purge: { event: "thing.image_purged", ownerId },
    save: jest.fn().mockResolvedValue(undefined),
  });

  const uploadedObject = (overrides: Record<string, unknown> = {}) => ({
    exists: true,
    contentType: "image/jpeg",
    sizeBytes: 2048,
    lastModified: new Date(),
    ...overrides,
  });

  beforeEach(async () => {
    s3Service = {
      getPresignedUploadUrl: jest.fn().mockResolvedValue("https://s3.example/put?sig=1"),
      getPresignedDownloadUrl: jest.fn().mockResolvedValue("https://s3.example/get?sig=1"),
      headObject: jest.fn().mockResolvedValue(uploadedObject()),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
      sha256OfObject: jest.fn().mockResolvedValue(sha256),
    };
    identicalCopies = { findRemovedImages: jest.fn().mockResolvedValue(new Map()) };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    evidenceService = buildEvidenceServiceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ImageUploadService,
        PhotoPurgeService,
        { provide: S3Service, useValue: s3Service },
        { provide: EvidenceService, useValue: evidenceService },
        { provide: IdenticalCopiesService, useValue: identicalCopies },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(ImageUploadService);
  });

  describe("createUpload", () => {
    it("mints a PUT URL for {prefix}{ownerId}/{uploadId}, bound to the declared type and size", async () => {
      const result = await service.createUpload(target, { contentType: "image/png", sizeBytes: 4096 });

      expect(result.uploadId).toMatch(UUID_PATTERN);
      expect(result.uploadUrl).toBe("https://s3.example/put?sig=1");
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith({
        key: buildImageS3Key(target.prefix, ownerId, result.uploadId),
        contentType: "image/png",
        contentLength: 4096,
        expiresInSeconds: IMAGE_UPLOAD_URL_TTL_SECONDS,
      });
    });

    it("returns when the URL stops being accepted, computed before signing", async () => {
      jest.useFakeTimers({ now: new Date("2026-09-23T12:00:00.000Z") });
      try {
        const result = await service.createUpload(target, { contentType: "image/png", sizeBytes: 4096 });

        expect(result.expiresAt).toEqual(new Date(Date.now() + IMAGE_UPLOAD_URL_TTL_SECONDS * 1000));
      } finally {
        jest.useRealTimers();
      }
    });

    it("carries a stable code on a rejected content type", async () => {
      const failure = await service
        .createUpload(target, { contentType: "image/gif", sizeBytes: 1024 })
        .catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(ApiException);
      expect((failure as ApiException).getResponse()).toEqual({
        code: "IMAGE_UNSUPPORTED_CONTENT_TYPE",
        message: resolveApiErrorMessage("IMAGE_UNSUPPORTED_CONTENT_TYPE", { contentType: "image/gif" }),
      });
    });

    it("propagates a presign failure from createUpload", async () => {
      s3Service.getPresignedUploadUrl.mockRejectedValue(new InternalServerErrorException("presign failed"));

      await expect(service.createUpload(target, { contentType: "image/png", sizeBytes: 4096 })).rejects.toThrow(
        InternalServerErrorException,
      );
    });

    it("mints a different upload id every time", async () => {
      const first = await service.createUpload(target, { contentType: "image/png", sizeBytes: 1 });
      const second = await service.createUpload(target, { contentType: "image/png", sizeBytes: 1 });

      expect(first.uploadId).not.toBe(second.uploadId);
    });

    it.each(["image/heic", "image/gif", "application/pdf", ""])("rejects the content type %p", async (contentType) => {
      await expect(service.createUpload(target, { contentType, sizeBytes: 1024 })).rejects.toThrow(
        new ApiException("IMAGE_UNSUPPORTED_CONTENT_TYPE", { contentType }),
      );
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, MAX_IMAGE_SIZE_BYTES + 1])("rejects the size %p", async (sizeBytes) => {
      await expect(service.createUpload(target, { contentType: "image/jpeg", sizeBytes })).rejects.toThrow(
        new ApiException("IMAGE_INVALID_SIZE", { sizeBytes }),
      );
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("accepts an image of exactly the maximum size", async () => {
      await expect(
        service.createUpload(target, { contentType: "image/webp", sizeBytes: MAX_IMAGE_SIZE_BYTES }),
      ).resolves.toEqual(expect.objectContaining({ uploadUrl: expect.any(String) as string }));
    });
  });

  describe("confirmUpload", () => {
    it("verifies the object at the server-derived key and saves it on an empty slot", async () => {
      const slot = slotWith(null);

      await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

      expect(s3Service.headObject).toHaveBeenCalledWith(key);
      expect(slot.save).toHaveBeenCalledWith({ key, sha256 });
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
    });

    it("writes the row before deleting the previous object when replacing", async () => {
      const slot = slotWith(previousKey);
      const calls: string[] = [];
      s3Service.deleteObjects.mockImplementation((deleted: string[]) => {
        calls.push(`delete:${deleted.join()}`);
        return Promise.resolve({ deleted, failed: [] });
      });
      slot.save.mockImplementation((saved: { key: string }) => {
        calls.push(`save:${saved.key}`);
        return Promise.resolve();
      });

      await service.confirmUpload(target, uploadId, slot);

      expect(calls).toEqual([`save:${key}`, `delete:${previousKey}`]);
    });

    it("keeps the previous object when its evidence copy fails on replace, and still saves the new key", async () => {
      const slot = slotWith(previousKey);
      evidenceService.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: [previousKey] });

      await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

      expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([previousKey]);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(slot.save).toHaveBeenCalledTimes(1);
      expect(slot.save).toHaveBeenCalledWith({ key, sha256 });
    });

    it("sets the new image all the same when the previous object cannot be deleted", async () => {
      const slot = slotWith(previousKey);
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

      expect(slot.save).toHaveBeenCalledWith({ key, sha256 });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ ...slot.purge, failed: 1 }),
        expect.any(String),
      );
    });

    describe("the bytes of an image the platform removed", () => {
      const refusal = new ApiException("PHOTO_REJECTED_MATCHES_REMOVED_IMAGE");

      it("refuses them, deletes the upload and keeps the image that was there", async () => {
        const slot = slotWith(previousKey);
        identicalCopies.findRemovedImages.mockResolvedValue(new Map([[sha256, "report-1"]]));

        await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(refusal);

        expect(identicalCopies.findRemovedImages).toHaveBeenCalledWith([sha256]);
        expect(s3Service.deleteObject.mock.calls).toEqual([[key]]);
        expect(slot.save).not.toHaveBeenCalled();
      });

      it("still refuses them when the upload can't be deleted", async () => {
        const slot = slotWith(null);
        identicalCopies.findRemovedImages.mockResolvedValue(new Map([[sha256, "report-1"]]));
        s3Service.deleteObject.mockRejectedValue(new InternalServerErrorException("s3 down"));

        await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(refusal);

        expect(slot.save).not.toHaveBeenCalled();
      });

      it("looks again once the image is saved, for one removed in between", async () => {
        const slot = slotWith(null);

        await service.confirmUpload(target, uploadId, slot);

        expect(evidenceService.removeKnownImages).toHaveBeenCalledWith([sha256]);
        expect(evidenceService.removeKnownImages.mock.invocationCallOrder[0]).toBeGreaterThan(
          slot.save.mock.invocationCallOrder[0],
        );
      });

      it("saves an image it can't hash without one, for the backfill", async () => {
        const slot = slotWith(null);
        s3Service.sha256OfObject.mockRejectedValue(new Error("timeout"));

        await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

        expect(slot.save).toHaveBeenCalledWith({ key, sha256: null });
        expect(logger.warn).toHaveBeenCalledWith({ event: "image.hash_failed", uploadId }, expect.any(String));
      });
    });

    it("is a no-op for the upload the slot already references, however old its object", async () => {
      const slot = slotWith(key);

      await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(slot.save).not.toHaveBeenCalled();
    });

    it("propagates a failed HEAD on confirm, deleting nothing and leaving the slot alone", async () => {
      const slot = slotWith(previousKey);
      s3Service.headObject.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(InternalServerErrorException);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(evidenceService.preserveBeforeDelete).not.toHaveBeenCalled();
      expect(slot.save).not.toHaveBeenCalled();
    });

    it("accepts an object modified just inside the confirm window", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-09-23T12:00:00.000Z"));
      try {
        const slot = slotWith(null);
        s3Service.headObject.mockResolvedValue(
          uploadedObject({ lastModified: new Date(Date.now() - IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS * 1000 + 1000) }),
        );

        await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);

        expect(slot.save).toHaveBeenCalledWith({ key, sha256 });
        expect(s3Service.deleteObject).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it("reports a missing object as 404 and leaves the slot alone", async () => {
      const slot = slotWith(previousKey);
      s3Service.headObject.mockResolvedValue({ exists: false });

      await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_NOT_FOUND", { uploadId }),
      );

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(slot.save).not.toHaveBeenCalled();
    });

    it.each([
      ["a disallowed content type", { contentType: "image/gif" }],
      ["a missing content type", { contentType: undefined }],
      ["an oversize object", { sizeBytes: MAX_IMAGE_SIZE_BYTES + 1 }],
      ["an empty object", { sizeBytes: 0 }],
      ["an object of unknown size", { sizeBytes: undefined }],
      ["an object stored with a content encoding", { contentEncoding: "gzip" }],
    ])("discards %s and keeps the previous image", async (_label, overrides) => {
      const slot = slotWith(previousKey);
      s3Service.headObject.mockResolvedValue(uploadedObject(overrides));

      await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_REJECTED", { uploadId }),
      );

      expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObject).toHaveBeenCalledWith(key);
      expect(slot.save).not.toHaveBeenCalled();
    });

    it.each([
      ["older than the confirm window", new Date(Date.now() - (IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS + 60) * 1000)],
      ["without a timestamp", undefined],
    ])("discards an object %s, which the orphan reconciler may already be deleting", async (_label, lastModified) => {
      const slot = slotWith(null);
      s3Service.headObject.mockResolvedValue(uploadedObject({ lastModified }));

      await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_EXPIRED", { uploadId }),
      );

      expect(s3Service.deleteObject).toHaveBeenCalledWith(key);
      expect(slot.save).not.toHaveBeenCalled();
    });

    it("still rejects when the discarded object cannot be deleted, and leaves it to the reconciler", async () => {
      s3Service.headObject.mockResolvedValue(uploadedObject({ contentType: "image/gif" }));
      s3Service.deleteObject.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await expect(service.confirmUpload(target, uploadId, slotWith(null))).rejects.toThrow(ApiException);

      expect(logger.warn).toHaveBeenCalledWith(
        { event: "image.upload_rejected.object_retained", uploadId },
        expect.any(String),
      );
    });

    it("keeps the previous object when the row write fails, so the confirm can be sent again", async () => {
      const slot = slotWith(previousKey);
      slot.save.mockRejectedValueOnce(new Error("db down"));

      await expect(service.confirmUpload(target, uploadId, slot)).rejects.toThrow("db down");
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();

      await expect(service.confirmUpload(target, uploadId, slot)).resolves.toBe(key);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith([previousKey]);
    });
  });

  describe("remove", () => {
    it("keeps a reported image's object when its evidence copy fails, and clears the row all the same", async () => {
      const slot = slotWith(previousKey);
      evidenceService.preserveBeforeDelete.mockResolvedValue({ deletable: [], retained: [previousKey] });

      await expect(service.remove(slot)).resolves.toBe(true);

      expect(evidenceService.preserveBeforeDelete).toHaveBeenCalledWith([previousKey]);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(slot.save).toHaveBeenCalledWith(null);
    });

    it("clears the row, then deletes the object", async () => {
      const slot = slotWith(previousKey);
      const calls: string[] = [];
      s3Service.deleteObjects.mockImplementation((deleted: string[]) => {
        calls.push(`delete:${deleted.join()}`);
        return Promise.resolve({ deleted, failed: [] });
      });
      slot.save.mockImplementation(() => {
        calls.push("save");
        return Promise.resolve();
      });

      await expect(service.remove(slot)).resolves.toBe(true);

      expect(calls).toEqual(["save", `delete:${previousKey}`]);
      expect(slot.save).toHaveBeenCalledWith(null);
    });

    it("removes the image all the same when its object cannot be deleted", async () => {
      const slot = slotWith(previousKey);
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await expect(service.remove(slot)).resolves.toBe(true);

      expect(slot.save).toHaveBeenCalledWith(null);
    });

    it("does nothing for an empty slot", async () => {
      const slot = slotWith(null);

      await expect(service.remove(slot)).resolves.toBe(false);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(slot.save).not.toHaveBeenCalled();
    });
  });

  describe("getDownloadUrl", () => {
    it("presigns a short-lived GET URL for a key", async () => {
      await expect(service.getDownloadUrl(key)).resolves.toBe("https://s3.example/get?sig=1");

      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith({
        key,
        expiresInSeconds: IMAGE_DOWNLOAD_URL_TTL_SECONDS,
      });
    });

    it.each([null, undefined])("returns null for %p without touching S3", async (unset) => {
      await expect(service.getDownloadUrl(unset)).resolves.toBeNull();

      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });
  });
});
