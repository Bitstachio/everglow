import { NotFoundException } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { Readable } from "node:stream";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { AccountPictureService } from "./account-picture.service";
import { pictureVersionOf } from "./profile-pictures";

// What is saved, and who may do it, is on a real Postgres: test/db/account-picture.db.spec.ts.
describe("AccountPictureService", () => {
  const moderatorId = "11111111-1111-4111-8111-111111111111";
  const userId = "22222222-2222-4222-8222-222222222222";
  const key = `avatars/${userId}/33333333-3333-4333-8333-333333333333`;
  const pictureVersion = pictureVersionOf(key)!;
  const logger = { setContext: jest.fn(), info: jest.fn() };
  const s3 = { getObjectStream: jest.fn() };
  const purge = { purgeObjects: jest.fn() };
  let prisma: DeepMockProxy<PrismaClient>;
  let service: AccountPictureService;

  const hasPicture = (avatarS3Key: string | null) =>
    prisma.user.findUnique.mockResolvedValue({ details: { avatarS3Key } } as never);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma = mockDeep<PrismaClient>();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.report.findMany.mockResolvedValue([]);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    prisma.adminAuditEntry.findFirst.mockResolvedValue(null);
    hasPicture(key);
    service = new AccountPictureService(prisma as never, s3 as never, purge as never, logger as never);
  });

  it("gives a picture a version that isn't its key, and none without one", () => {
    expect(pictureVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(pictureVersionOf(`${key}0`)).not.toBe(pictureVersion);
    expect(pictureVersionOf(null)).toBeNull();
  });

  describe("open", () => {
    const body = () => Readable.from([Buffer.from("jpeg")]);

    it("records the look, then hands the picture out", async () => {
      s3.getObjectStream.mockResolvedValue({ body: body(), contentType: "image/jpeg", contentLength: 4 });

      await expect(service.open(userId, moderatorId, pictureVersion)).resolves.toMatchObject({
        contentType: "image/jpeg",
        contentLength: 4,
      });

      expect(s3.getObjectStream).toHaveBeenCalledWith(key);
      expect(prisma.adminAuditEntry.create).toHaveBeenCalledWith({
        data: {
          action: "ACCOUNT_PICTURE_VIEWED",
          actorId: moderatorId,
          targetUserId: userId,
          details: { pictureVersion },
        },
      });
      expect(logger.info).toHaveBeenCalledWith(
        { event: "user.picture.viewed", userId, moderatorId, audit: true },
        expect.any(String),
      );
    });

    it("keeps the picture shut, and closes it, when the look can't be recorded", async () => {
      const unseen = body();
      s3.getObjectStream.mockResolvedValue({ body: unseen });
      prisma.adminAuditEntry.create.mockRejectedValue(new Error("no database"));

      await expect(service.open(userId, moderatorId, pictureVersion)).rejects.toThrow("no database");

      expect(unseen.destroyed).toBe(true);
      expect(logger.info).not.toHaveBeenCalled();
    });

    it.each([
      ["another picture", `${key}0`],
      ["no picture", null],
    ])("reads no file when the account has %s now", async (_what, now) => {
      hasPicture(now);

      await expect(service.open(userId, moderatorId, pictureVersion)).rejects.toBeInstanceOf(
        ChangedSinceShownException,
      );

      expect(s3.getObjectStream).not.toHaveBeenCalled();
      expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
    });

    it("answers 404 when the file is gone, and records no look", async () => {
      s3.getObjectStream.mockResolvedValue(null);

      await expect(service.open(userId, moderatorId, pictureVersion)).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("clears the row and records it, and deletes the file last", async () => {
      await service.remove(userId, moderatorId, pictureVersion);

      expect(prisma.userDetails.update).toHaveBeenCalledWith({
        where: { userId },
        data: { avatarS3Key: null, avatarSha256: null },
      });
      expect(purge.purgeObjects).toHaveBeenCalledWith([key], {
        event: "user.account.photos_purged",
        userId,
        moderatorId,
      });
      const order = [prisma.userDetails.update, prisma.adminAuditEntry.create, purge.purgeObjects].map(
        (step) => (step as unknown as jest.Mock).mock.invocationCallOrder[0],
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it.each([
      ["another picture", `${key}0`],
      ["no picture", null],
    ])("changes nothing when the account has %s now", async (_what, now) => {
      hasPicture(now);

      await expect(service.remove(userId, moderatorId, pictureVersion)).rejects.toBeInstanceOf(
        ChangedSinceShownException,
      );

      expect(prisma.userDetails.update).not.toHaveBeenCalled();
      expect(prisma.adminAuditEntry.create).not.toHaveBeenCalled();
      expect(purge.purgeObjects).not.toHaveBeenCalled();
    });

    it("answers 404 for an account that is gone", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.remove(userId, moderatorId, pictureVersion)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
