import { InternalServerErrorException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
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
import { UserAvatarService } from "./user-avatar.service";
import { USER_AVATAR_S3_KEY_PREFIX } from "./users.constants";
import { UsersService } from "./users.service";
import { UserWithDetails } from "./users.types";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";

// The real ImageUploadService runs against a stubbed S3Service: what matters
// here is the avatar flow end to end (key derivation, verification, ordering,
// the conditional row write), not a re-statement of calls into a mock of it.
describe("UserAvatarService", () => {
  let evidenceService: EvidenceServiceMock;
  let service: UserAvatarService;
  let prisma: DeepMockProxy<PrismaClient>;
  let usersService: { getById: jest.Mock; getOnboardedById: jest.Mock };
  let s3Service: {
    getPresignedUploadUrl: jest.Mock;
    getPresignedDownloadUrl: jest.Mock;
    headObject: jest.Mock;
    deleteObject: jest.Mock;
    deleteObjects: jest.Mock;
    sha256OfObject: jest.Mock;
  };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };

  const userId = "11111111-1111-1111-1111-111111111111";
  const uploadId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const previousUploadId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const avatarKey = buildImageS3Key(USER_AVATAR_S3_KEY_PREFIX, userId, uploadId);
  const previousAvatarKey = buildImageS3Key(USER_AVATAR_S3_KEY_PREFIX, userId, previousUploadId);
  const sha256 = "ab".repeat(32);
  const now = new Date("2026-06-10T12:00:00.000Z");

  const userWithAvatar = (avatarS3Key: string | null): UserWithDetails => ({
    id: userId,
    providerSub: "auth0|abc123",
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
    details: {
      id: "22222222-2222-2222-2222-222222222222",
      userId,
      username: "jane",
      name: "Jane Doe",
      avatarS3Key,
      avatarSha256: null,
      createdAt: now,
      updatedAt: now,
    },
  });

  const uploadedObject = (overrides: Record<string, unknown> = {}) => ({
    exists: true,
    contentType: "image/jpeg",
    sizeBytes: 2048,
    lastModified: new Date(),
    ...overrides,
  });

  const notOnboarded = new ApiException("ONBOARDING_INCOMPLETE");

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    prisma.userDetails.updateMany.mockResolvedValue({ count: 1 });
    usersService = {
      getById: jest.fn().mockResolvedValue(userWithAvatar(avatarKey)),
      getOnboardedById: jest.fn().mockResolvedValue(userWithAvatar(null)),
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
        UserAvatarService,
        ImageUploadService,
        PhotoPurgeService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: usersService },
        { provide: S3Service, useValue: s3Service },
        { provide: EvidenceService, useValue: evidenceService },
        { provide: IdenticalCopiesService, useValue: { findRemovedImages: () => Promise.resolve(new Map()) } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(UserAvatarService);
  });

  describe("createUpload", () => {
    it("mints an upload under avatars/{userId}/ for an onboarded user", async () => {
      const result = await service.createUpload(userId, { contentType: "image/jpeg", sizeBytes: 2048 });

      expect(result.uploadUrl).toBe("https://s3.example/put?sig=1");
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          key: buildImageS3Key(USER_AVATAR_S3_KEY_PREFIX, userId, result.uploadId),
          contentType: "image/jpeg",
          contentLength: 2048,
        }),
      );
    });

    it("refuses before onboarding without minting anything", async () => {
      usersService.getOnboardedById.mockRejectedValue(notOnboarded);

      await expect(service.createUpload(userId, { contentType: "image/jpeg", sizeBytes: 2048 })).rejects.toThrow(
        notOnboarded,
      );

      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("writes nothing to the database: uploads are stateless", async () => {
      await service.createUpload(userId, { contentType: "image/jpeg", sizeBytes: 2048 });

      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("confirmUpload", () => {
    it("verifies the caller's own key, sets it, and returns the refreshed user", async () => {
      const result = await service.confirmUpload(userId, uploadId);

      expect(s3Service.headObject).toHaveBeenCalledWith(avatarKey);
      expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
        where: { userId, avatarS3Key: null },
        data: { avatarS3Key: avatarKey, avatarSha256: sha256 },
      });
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(result).toEqual(userWithAvatar(avatarKey));
      expect(logger.info).toHaveBeenCalledWith(
        { event: "user.avatar.set", userId, uploadId, replaced: false, audit: true },
        "User avatar set",
      );
    });

    it("deletes the replaced avatar's object after pointing the row at the new one", async () => {
      usersService.getOnboardedById.mockResolvedValue(userWithAvatar(previousAvatarKey));

      await service.confirmUpload(userId, uploadId);

      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith([previousAvatarKey]);
      expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
        where: { userId, avatarS3Key: previousAvatarKey },
        data: { avatarS3Key: avatarKey, avatarSha256: sha256 },
      });
      expect(prisma.userDetails.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "user.avatar.set", replaced: true, audit: true }),
        expect.any(String),
      );
    });

    it("sets the new avatar all the same when the old object cannot be deleted", async () => {
      usersService.getOnboardedById.mockResolvedValue(userWithAvatar(previousAvatarKey));
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await service.confirmUpload(userId, uploadId);

      expect(prisma.userDetails.updateMany).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ replaced: true }), expect.any(String));
    });

    it("is idempotent for the avatar that is already set", async () => {
      const current = userWithAvatar(avatarKey);
      usersService.getOnboardedById.mockResolvedValue(current);

      await expect(service.confirmUpload(userId, uploadId)).resolves.toBe(current);

      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("reports 404 when nothing was uploaded", async () => {
      s3Service.headObject.mockResolvedValue({ exists: false });

      await expect(service.confirmUpload(userId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_NOT_FOUND", { uploadId }),
      );

      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ["a disallowed content type", { contentType: "image/heic" }],
      ["an oversize object", { sizeBytes: MAX_IMAGE_SIZE_BYTES + 1 }],
    ])("discards %s and keeps the current avatar", async (_label, overrides) => {
      usersService.getOnboardedById.mockResolvedValue(userWithAvatar(previousAvatarKey));
      s3Service.headObject.mockResolvedValue(uploadedObject(overrides));

      await expect(service.confirmUpload(userId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_REJECTED", { uploadId }),
      );

      expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObject).toHaveBeenCalledWith(avatarKey);
      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
    });

    it("rejects an upload left unconfirmed past the window", async () => {
      const lastModified = new Date(Date.now() - (IMAGE_UPLOAD_CONFIRM_WINDOW_SECONDS + 60) * 1000);
      s3Service.headObject.mockResolvedValue(uploadedObject({ lastModified }));

      await expect(service.confirmUpload(userId, uploadId)).rejects.toThrow(
        new ApiException("IMAGE_UPLOAD_EXPIRED", { uploadId }),
      );

      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
    });

    it("tells the loser of two racing confirms to retry instead of orphaning the winner's object", async () => {
      prisma.userDetails.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.confirmUpload(userId, uploadId)).rejects.toMatchObject({
        response: {
          code: "AVATAR_CHANGED_CONCURRENTLY",
          message: resolveApiErrorMessage("AVATAR_CHANGED_CONCURRENTLY"),
        },
      });

      expect(logger.info).not.toHaveBeenCalled();
    });

    it("refuses before onboarding without touching S3", async () => {
      usersService.getOnboardedById.mockRejectedValue(notOnboarded);

      await expect(service.confirmUpload(userId, uploadId)).rejects.toThrow(notOnboarded);

      expect(s3Service.headObject).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("clears the column, then deletes the object", async () => {
      usersService.getOnboardedById.mockResolvedValue(userWithAvatar(avatarKey));

      await service.remove(userId);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith([avatarKey]);
      expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
        where: { userId, avatarS3Key: avatarKey },
        data: { avatarS3Key: null, avatarSha256: null },
      });
      expect(prisma.userDetails.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
      expect(logger.info).toHaveBeenCalledWith(
        { event: "user.avatar.removed", userId, audit: true },
        "User avatar removed",
      );
    });

    it("removes the avatar all the same when its object cannot be deleted", async () => {
      usersService.getOnboardedById.mockResolvedValue(userWithAvatar(avatarKey));
      s3Service.deleteObjects.mockRejectedValue(new InternalServerErrorException("s3 down"));

      await service.remove(userId);

      expect(prisma.userDetails.updateMany).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ failed: 1 }), expect.any(String));
    });

    it("is a silent no-op when there is no avatar", async () => {
      await service.remove(userId);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("refuses before onboarding", async () => {
      usersService.getOnboardedById.mockRejectedValue(notOnboarded);

      await expect(service.remove(userId)).rejects.toThrow(notOnboarded);
    });
  });

  describe("getAvatarUrl", () => {
    // Nothing on their own profile tells them that the platform is looking at a report.
    it("shows a person their own picture while it is hidden from everyone else", async () => {
      prisma.report.findMany.mockResolvedValue([{ reportedUserId: userId }] as never);

      await expect(service.getAvatarUrl(userWithAvatar(avatarKey))).resolves.toBe("https://s3.example/get?sig=1");
    });

    it("presigns the avatar of a user who has one", async () => {
      await expect(service.getAvatarUrl(userWithAvatar(avatarKey))).resolves.toBe("https://s3.example/get?sig=1");

      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ key: avatarKey }));
    });

    it.each([
      ["without an avatar", userWithAvatar(null)],
      ["who has not onboarded", { ...userWithAvatar(null), details: null }],
    ])("returns null for a user %s", async (_label, user) => {
      await expect(service.getAvatarUrl(user)).resolves.toBeNull();

      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });
  });

  // Audit lines identify the principal and the upload; presigned URLs carry a
  // signature and must never reach the logs.
  it("never logs a URL or an S3 key", async () => {
    usersService.getOnboardedById.mockResolvedValue(userWithAvatar(previousAvatarKey));
    await service.confirmUpload(userId, uploadId);
    usersService.getOnboardedById.mockResolvedValue(userWithAvatar(avatarKey));
    await service.remove(userId);

    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).not.toContain("https://");
    expect(logged).not.toContain(USER_AVATAR_S3_KEY_PREFIX);
  });
});
