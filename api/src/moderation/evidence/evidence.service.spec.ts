import { ConfigService } from "@nestjs/config";
import { PrismaClient, ReportEvidence } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service, S3SourceGoneError } from "src/sdk/aws/s3/s3.service";
import { EvidenceService } from "./evidence.service";
import { IdenticalCopiesService } from "./identical-copies.service";

describe("EvidenceService", () => {
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const otherReportId = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
  const photoKey = "photos/u/e/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const otherKey = "photos/u/e/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const now = new Date("2027-10-06T04:00:00.000Z");

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { copyObject: jest.Mock; deleteObject: jest.Mock; headObject: jest.Mock; deleteObjects: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let identicalCopies: { findRemovedImages: jest.Mock; removeCopies: jest.Mock; findReportsWithCopiesLeft: jest.Mock };
  let service: EvidenceService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    s3Service = {
      copyObject: jest.fn().mockResolvedValue({ sha256: "ab".repeat(32) }),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      headObject: jest.fn().mockResolvedValue({ exists: true }),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const config = {
      getOrThrow: jest.fn(
        (key: string) => ({ "moderation.evidenceJobBatchSize": 50, "moderation.reportRetentionDays": 365 })[key],
      ),
    };
    identicalCopies = {
      findRemovedImages: jest.fn().mockResolvedValue(new Map()),
      removeCopies: jest.fn().mockResolvedValue([]),
      findReportsWithCopiesLeft: jest.fn().mockResolvedValue([]),
    };
    service = new EvidenceService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      config as unknown as ConfigService,
      logger as unknown as PinoLogger,
      identicalCopies as unknown as IdenticalCopiesService,
    );
    prisma.reportEvidence.update.mockResolvedValue({} as never);
    prisma.reportEvidence.updateMany.mockResolvedValue({ count: 1 });
  });

  /** The files of the bucket, once a copy was made and the update of its row failed. */
  const copyWithoutItsRow = async () => {
    const files = new Set([photoKey]);
    s3Service.copyObject.mockImplementation((_: string, to: string) => {
      files.add(to);
      return Promise.resolve({ sha256: null });
    });
    s3Service.headObject.mockImplementation((key: string) => Promise.resolve({ exists: files.has(key) }));
    s3Service.deleteObject.mockImplementation((key: string) => Promise.resolve(void files.delete(key)));
    s3Service.deleteObjects.mockImplementation((keys: string[]) => {
      keys.forEach((key) => files.delete(key));
      return Promise.resolve({ deleted: keys, failed: [] });
    });
    prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
    prisma.reportEvidence.updateMany.mockRejectedValueOnce(new Error("db down"));
    await expect(service.preserveBeforeDelete([photoKey])).resolves.toMatchObject({ retained: [photoKey] });
    expect(files).toContain(`evidence/${reportId}/${photoKey}`);
    prisma.reportEvidence.update.mockClear();
    return files;
  };

  describe("writeSnapshot", () => {
    it("copies the subject's username, since nothing would say who they were once the account is gone", async () => {
      prisma.userDetails.findUnique.mockResolvedValue({ username: "ana" } as never);

      await service.writeSnapshot(prisma, reportId, {
        objectS3Key: photoKey,
        contentType: "image/jpeg",
        sizeBytes: 1024,
        subjectUserId: "22222222-2222-2222-2222-222222222222",
      });

      expect(prisma.reportEvidence.create).toHaveBeenCalledWith({
        data: {
          reportId,
          objectS3Key: photoKey,
          contentType: "image/jpeg",
          sizeBytes: 1024,
          subjectUserId: "22222222-2222-2222-2222-222222222222",
          subjectUsername: "ana",
        },
      });
    });

    it("writes a snapshot with nothing but the report for a target with no subject or object", async () => {
      await service.writeSnapshot(prisma, reportId, {});

      expect(prisma.userDetails.findUnique).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.create).toHaveBeenCalledWith({
        data: {
          reportId,
          objectS3Key: null,
          contentType: null,
          sizeBytes: null,
          subjectUserId: null,
          subjectUsername: null,
        },
      });
    });
  });

  describe("preserveBeforeDelete", () => {
    it("lets every key go when none is reported, copying nothing", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([]);

      await expect(service.preserveBeforeDelete([photoKey, otherKey])).resolves.toEqual({
        deletable: [photoKey, otherKey],
        retained: [],
      });
      expect(s3Service.copyObject).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith({
        where: { objectS3Key: { in: [photoKey, otherKey] }, evidenceS3Key: null },
        select: { id: true, reportId: true, objectS3Key: true },
      });
    });

    it("copies a reported object to evidence/{reportId}/, records the copy and its hash, then lets it go", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);

      await expect(service.preserveBeforeDelete([photoKey])).resolves.toEqual({ deletable: [photoKey], retained: [] });

      const evidenceS3Key = `evidence/${reportId}/${photoKey}`;
      expect(s3Service.copyObject).toHaveBeenCalledWith(photoKey, evidenceS3Key);
      expect(prisma.reportEvidence.updateMany).toHaveBeenCalledWith({
        where: { id: "ev-1", objectS3Key: { not: null } },
        data: {
          evidenceS3Key,
          sha256: "ab".repeat(32),
          quarantinedAt: expect.any(Date) as unknown,
          quarantineFailedAt: null,
        },
      });
    });

    it("makes one copy per report when several reports are about the same object", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([
        { id: "ev-1", reportId, objectS3Key: photoKey },
        { id: "ev-2", reportId: otherReportId, objectS3Key: photoKey },
      ] as never);

      await service.preserveBeforeDelete([photoKey]);

      expect(s3Service.copyObject).toHaveBeenCalledWith(photoKey, `evidence/${reportId}/${photoKey}`);
      expect(s3Service.copyObject).toHaveBeenCalledWith(photoKey, `evidence/${otherReportId}/${photoKey}`);
    });

    it("keeps the original when its copy fails, marks it for the retry and alerts", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      s3Service.copyObject.mockRejectedValue(new Error("s3 down"));

      await expect(service.preserveBeforeDelete([photoKey, otherKey])).resolves.toEqual({
        deletable: [otherKey],
        retained: [photoKey],
      });
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { id: "ev-1" },
        data: { quarantineFailedAt: expect.any(Date) as unknown },
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
        expect.any(String),
      );
    });

    it("keeps nothing for an original that is gone from storage already, and alerts without a retry", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      s3Service.copyObject.mockRejectedValue(new S3SourceGoneError(photoKey));

      await expect(service.preserveBeforeDelete([photoKey])).resolves.toEqual({ deletable: [photoKey], retained: [] });
      expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.updateMany.mock.calls).toEqual([
        [{ where: { id: "ev-1", objectS3Key: photoKey, evidenceS3Key: null }, data: { quarantineFailedAt: null } }],
      ]);
      expect(logger.error.mock.calls).toEqual([
        [expect.objectContaining({ event: "report.evidence.copy_failed", reportId }), expect.any(String)],
      ]);
    });

    it("keeps every key when it can't tell which are evidence", async () => {
      prisma.reportEvidence.findMany.mockRejectedValue(new Error("db down"));

      await expect(service.preserveBeforeDelete([photoKey, otherKey])).resolves.toEqual({
        deletable: [],
        retained: [photoKey, otherKey],
      });
    });

    it("asks nothing for an empty delete", async () => {
      await expect(service.preserveBeforeDelete([])).resolves.toEqual({ deletable: [], retained: [] });
      expect(prisma.reportEvidence.findMany).not.toHaveBeenCalled();
    });
  });

  // Which reports' evidence is of a removed image is test/db/removed-intimate-image.db.spec.ts.
  describe("discardImages", () => {
    const evidenceS3Key = `evidence/${reportId}/${photoKey}`;
    const forgotten = {
      where: { id: "ev-1" },
      data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
    };

    /** The evidence of the removed image, as every lookup finds it, and its report once it is locked. */
    const removedImage = (
      row: Record<string, unknown> = {},
      report: Record<string, unknown> = { reason: "NON_CONSENSUAL_INTIMATE_IMAGE", holdUntil: null },
    ) => {
      const evidence = { id: "ev-1", reportId, evidenceS3Key, objectS3Key: photoKey, sha256: "ab".repeat(32), ...row };
      prisma.reportEvidence.findMany.mockResolvedValue([evidence] as never);
      prisma.reportEvidence.findUnique.mockResolvedValue({ ...evidence, report } as never);
      prisma.photo.count.mockResolvedValue(0);
      prisma.event.count.mockResolvedValue(0);
      prisma.userDetails.count.mockResolvedValue(0);
      prisma.reportEvidence.count.mockResolvedValue(0);
    };

    it.each(["NON_CONSENSUAL_INTIMATE_IMAGE", "HARASSMENT"])(
      "deletes the evidence copy of a %s report and forgets its objects, keeping the hash",
      async (reason) => {
        removedImage({}, { reason, holdUntil: null });

        await service.discardImages([reportId]);

        expect(s3Service.deleteObject).toHaveBeenCalledWith(evidenceS3Key);
        expect(prisma.reportEvidence.update.mock.calls).toEqual([[forgotten]]);
      },
    );

    it.each([
      { kept: "a report under a hold", report: { reason: "HARASSMENT", holdUntil: new Date(now.getTime() + 1) } },
      { kept: "a child-safety report", report: { reason: "CHILD_SAFETY", holdUntil: null } },
    ])("keeps the copy of $kept, as it is once its row is locked", async ({ report }) => {
      removedImage({}, report);

      await service.discardImages([reportId], now);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
    });

    it("deletes the original of an image whose copy had failed but whose hash is known, so nothing is retried", async () => {
      removedImage({ evidenceS3Key: null });
      s3Service.headObject.mockResolvedValue({ exists: false });

      await service.discardImages([reportId], now);

      expect(s3Service.headObject).toHaveBeenCalledWith(evidenceS3Key);
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith(forgotten);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(expect.arrayContaining([photoKey]));
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.discarded", copyDeleted: false }),
        expect.stringContaining("no copy to delete"),
      );
    });

    describe("a copy whose row was never updated", () => {
      it("goes with the rest of the image's evidence", async () => {
        const files = await copyWithoutItsRow();
        removedImage({ evidenceS3Key: null });

        await service.discardImages([reportId], now);

        expect(files).not.toContain(evidenceS3Key);
        expect(prisma.reportEvidence.update.mock.calls).toEqual([[forgotten]]);
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.evidence.discarded", copyDeleted: true }),
          expect.any(String),
        );
      });

      it.each([
        { kept: "a report under a hold", report: { reason: "HARASSMENT", holdUntil: new Date(now.getTime() + 1) } },
        { kept: "a report that always keeps its copy", report: { reason: "CHILD_SAFETY", holdUntil: null } },
      ])("stays for $kept", async ({ report }) => {
        const files = await copyWithoutItsRow();
        removedImage({ evidenceS3Key: null }, report);

        await service.discardImages([reportId], now);

        expect(files).toContain(evidenceS3Key);
        expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
      });

      it.each(["headObject", "deleteObject"] as const)(
        "keeps its row for the next run, and says nothing was deleted, when S3 fails at %s",
        async (step) => {
          await copyWithoutItsRow();
          removedImage({ evidenceS3Key: null });
          s3Service[step].mockRejectedValue(new Error("s3 down"));

          await service.discardImages([reportId], now);

          expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
          expect(logger.info).not.toHaveBeenCalled();
          expect(logger.error).toHaveBeenLastCalledWith(
            expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
            expect.any(String),
          );
        },
      );
    });

    it("leaves that original alone while something still needs it", async () => {
      removedImage({ evidenceS3Key: null });
      prisma.reportEvidence.count.mockResolvedValue(1);

      await service.discardImages([reportId], now);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    describe("an image that could not be hashed", () => {
      const unhashed = (overrides: Record<string, unknown> = {}) =>
        removedImage({ evidenceS3Key: null, sha256: null, ...overrides });

      it.each([
        { state: "is still stored", head: () => Promise.resolve({ exists: true }) },
        { state: "can't be looked up, with S3 down", head: () => Promise.reject(new Error("s3 down")) },
      ])("keeps the original for the copy retry, and alerts, when it $state", async ({ head }) => {
        unhashed();
        s3Service.headObject.mockImplementation(head);

        await service.discardImages([reportId], now);

        expect(s3Service.headObject).toHaveBeenCalledWith(photoKey);
        expect(prisma.reportEvidence.update.mock.calls).toEqual([
          [{ where: { id: "ev-1" }, data: { quarantineFailedAt: now } }],
        ]);
        expect(s3Service.deleteObject).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
          expect.any(String),
        );
      });

      it("keeps the evidence copy when that is what is stored; the job finds it again by its key", async () => {
        unhashed({ evidenceS3Key });

        await service.discardImages([reportId], now);

        expect(s3Service.headObject).toHaveBeenCalledWith(evidenceS3Key);
        expect(s3Service.deleteObject).not.toHaveBeenCalled();
        expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
      });

      it("gives up on an image that is gone from storage, so it isn't retried for ever", async () => {
        unhashed();
        s3Service.headObject.mockResolvedValue({ exists: false });

        await service.discardImages([reportId], now);

        expect(prisma.reportEvidence.update).toHaveBeenCalledWith(forgotten);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.evidence.hash_lost", reportId }),
          expect.any(String),
        );
      });
    });

    it("removes the image's identical copies first and discards their evidence with its own", async () => {
      const copyReportId = "ffffffff-ffff-ffff-ffff-ffffffffffff";
      identicalCopies.removeCopies.mockResolvedValue([copyReportId]);
      prisma.reportEvidence.findMany.mockResolvedValue([]);

      await service.discardImages([reportId], now);

      expect(identicalCopies.removeCopies).toHaveBeenCalledWith([reportId], now);
      expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ reportId: { in: [reportId, copyReportId] } }) as unknown,
        }),
      );
    });

    it("looks for no copies when no report closed", async () => {
      await service.discardImages([]);

      expect(identicalCopies.removeCopies).not.toHaveBeenCalled();
    });

    it("keeps the row pointing at a copy it could not delete, and alerts", async () => {
      removedImage();
      s3Service.deleteObject.mockRejectedValue(new Error("s3 down"));

      await service.discardImages([reportId]);

      expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe("removeKnownImages", () => {
    const hash = "ab".repeat(32);

    it("removes what has the bytes of a removed image, then discards the evidence of those reports", async () => {
      identicalCopies.findRemovedImages.mockResolvedValue(new Map([[hash, "removal-1"]]));
      identicalCopies.removeCopies.mockResolvedValue(["linked-1"]);
      const discard = jest.spyOn(service, "discardImages").mockResolvedValue(undefined);

      await expect(service.removeKnownImages([hash], now)).resolves.toBe(1);

      expect(identicalCopies.removeCopies).toHaveBeenCalledWith(["removal-1"], now);
      expect(discard).toHaveBeenCalledWith(["linked-1"], now);
    });

    it("does nothing for bytes nobody removed", async () => {
      identicalCopies.findRemovedImages.mockResolvedValue(new Map());

      await expect(service.removeKnownImages([hash], now)).resolves.toBe(0);

      expect(identicalCopies.removeCopies).not.toHaveBeenCalled();
    });
  });

  describe("findKeysAwaitingQuarantine", () => {
    it("returns the keys a report's evidence still needs as the original", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([{ objectS3Key: photoKey }] as never);

      await expect(service.findKeysAwaitingQuarantine([photoKey, otherKey])).resolves.toEqual([photoKey]);
    });
  });

  describe("runEvidenceJob", () => {
    beforeEach(() => {
      prisma.reportEvidence.findMany.mockResolvedValue([]);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.photo.count.mockResolvedValue(0);
      prisma.event.count.mockResolvedValue(0);
      prisma.userDetails.count.mockResolvedValue(0);
      // By its id: a failed copy is still waiting. By its key: nothing else waits for the original.
      prisma.reportEvidence.count.mockImplementation(((args: { where: { id?: string } }) =>
        Promise.resolve(args.where.id ? 1 : 0)) as never);
      prisma.$queryRaw.mockResolvedValue([]);
    });

    it("retries failed copies, then deletes the original once nothing references it", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);

      const result = await service.runEvidenceJob(now);

      expect(s3Service.copyObject).toHaveBeenCalledWith(photoKey, `evidence/${reportId}/${photoKey}`);
      // The delete that retained it kept its derived copies; they go with it in one batch.
      expect(s3Service.deleteObjects).toHaveBeenCalledWith([
        photoKey,
        `derived/${photoKey}/thumb.webp`,
        `derived/${photoKey}/large.jpg`,
      ]);
      expect(result).toMatchObject({ retried: 1, quarantined: 1 });
    });

    it("keeps an original that is still someone's profile picture", async () => {
      const avatarKey = "avatars/user-1/upload-1";
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: avatarKey }] as never);
      prisma.userDetails.count.mockResolvedValue(1);

      await service.runEvidenceJob(now);

      expect(prisma.userDetails.count).toHaveBeenCalledWith({ where: { avatarS3Key: avatarKey } });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("finishes the removal once a retried copy has recorded the hash: identical copies go, and the evidence", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      const discard = jest.spyOn(service, "discardImages");

      await service.runEvidenceJob(now);

      expect(discard).toHaveBeenCalledWith([reportId]);
      expect(identicalCopies.removeCopies).toHaveBeenCalledWith([reportId], expect.any(Date));
    });

    it("finishes it for every report on the object, since another one may have removed it", async () => {
      prisma.reportEvidence.findMany
        .mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never)
        .mockResolvedValueOnce([{ reportId: otherReportId }] as never);
      const discard = jest.spyOn(service, "discardImages").mockResolvedValue(undefined);

      await service.runEvidenceJob(now);

      expect(discard).toHaveBeenCalledWith([reportId, otherReportId]);
    });

    it("skips a failed copy that was discarded since the batch was read", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      prisma.reportEvidence.count.mockResolvedValue(0);

      await expect(service.runEvidenceJob(now)).resolves.toMatchObject({ retried: 0, quarantined: 0 });

      expect(s3Service.copyObject).not.toHaveBeenCalled();
    });

    it("goes on with the job when finishing a removal fails", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      jest.spyOn(service, "discardImages").mockRejectedValueOnce(new Error("db down"));

      await expect(service.runEvidenceJob(now)).resolves.toMatchObject({ retried: 1, quarantined: 1 });

      expect(s3Service.deleteObjects).toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
        expect.any(String),
      );
    });

    it("removes copies of a removed image that an earlier run left up, and says so", async () => {
      identicalCopies.findReportsWithCopiesLeft.mockResolvedValue([reportId, otherReportId]);
      // One failure must not keep the other image's copies up, or stop the job.
      identicalCopies.removeCopies.mockRejectedValueOnce(new Error("deadlock detected"));

      await expect(service.runEvidenceJob(now)).resolves.toBeDefined();

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "report.identical_copies.found_late",
          images: 2,
          reportIds: [reportId, otherReportId],
        }),
        expect.any(String),
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
        expect.any(String),
      );
      expect(identicalCopies.removeCopies).toHaveBeenLastCalledWith([otherReportId], now);
    });

    it("deletes a retried cover without derived keys", async () => {
      const coverKey = "event-covers/e/c";
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: coverKey }] as never);

      await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith([coverKey]);
    });

    it("leaves the original and its derived copies alone after a successful retry while a photo still points at it", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      prisma.photo.count.mockResolvedValue(1);

      await service.runEvidenceJob(now);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("leaves the original and its derived copies alone when the retry fails again", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      s3Service.copyObject.mockRejectedValue(new Error("s3 down"));

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(result).toMatchObject({ retried: 1, quarantined: 0 });
    });

    describe("when the original of a failed copy is gone from storage", () => {
      const failed = { id: "ev-1", reportId, objectS3Key: photoKey };
      beforeEach(() => {
        prisma.reportEvidence.findMany.mockResolvedValueOnce([failed] as never);
        s3Service.copyObject.mockRejectedValue(new S3SourceGoneError(photoKey));
      });

      it("gives the copy up and deletes the derived copies kept with the original", async () => {
        const result = await service.runEvidenceJob(now);

        expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
        expect(prisma.reportEvidence.updateMany).toHaveBeenCalledWith({
          where: { id: "ev-1", objectS3Key: photoKey, evidenceS3Key: null },
          data: { quarantineFailedAt: null },
        });
        expect(s3Service.deleteObjects).toHaveBeenCalledWith([
          photoKey,
          `derived/${photoKey}/thumb.webp`,
          `derived/${photoKey}/large.jpg`,
        ]);
        expect(result).toMatchObject({ retried: 1, quarantined: 0 });
      });

      it("leaves the derived copies while a photo still points at it", async () => {
        prisma.photo.count.mockResolvedValue(1);

        await service.runEvidenceJob(now);

        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it.each([
        { problem: "the row names another object by now", answer: () => Promise.resolve({ count: 0 }) },
        { problem: "that can't be saved", answer: () => Promise.reject(new Error("db down")) },
      ])("tries again on the next run when $problem", async ({ answer }) => {
        prisma.reportEvidence.updateMany.mockImplementation(answer as never);

        await service.runEvidenceJob(now);

        expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
          where: { id: "ev-1" },
          data: { quarantineFailedAt: expect.any(Date) as unknown },
        });
        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });
    });

    /** The purge finds these, and finds them again once they are locked. The two lookups before it find nothing. */
    const expire = (reports: Array<{ id: string; evidence: Partial<ReportEvidence> | null }>) =>
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(reports as never)
        .mockResolvedValueOnce(reports as never);

    it("purges closed reports past the retention window that aren't held, objects first", async () => {
      expire([
        { id: reportId, evidence: { evidenceS3Key: `evidence/${reportId}/${photoKey}` } },
        { id: otherReportId, evidence: null },
      ]);
      s3Service.deleteObjects.mockResolvedValue({ deleted: [`evidence/${reportId}/${photoKey}`], failed: [] });
      prisma.report.deleteMany.mockResolvedValue({ count: 2 });

      const result = await service.runEvidenceJob(now);

      const cutoff = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: {
          status: { not: "OPEN" },
          resolvedAt: { lt: cutoff },
          OR: [{ holdUntil: null }, { holdUntil: { lt: now } }],
        },
        orderBy: { resolvedAt: "asc" },
        take: 50,
        select: { id: true },
      });
      expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.report.deleteMany.mock.invocationCallOrder[0],
      );
      expect(prisma.report.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [reportId, otherReportId] } } });
      expect(result).toMatchObject({ purgedReports: 2, purgedObjects: 1, purgeFailed: 0 });
    });

    it("keeps a report whose evidence object couldn't be deleted, for the next run", async () => {
      const key = `evidence/${reportId}/${photoKey}`;
      expire([
        { id: reportId, evidence: { evidenceS3Key: key } },
        { id: otherReportId, evidence: null },
      ]);
      s3Service.deleteObjects.mockResolvedValue({ deleted: [], failed: [{ key, code: "InternalError" }] });
      prisma.report.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.runEvidenceJob(now);

      expect(prisma.report.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [otherReportId] } } });
      expect(result).toMatchObject({ purgedReports: 1, purgeFailed: 1 });
    });

    it("keeps every expired report when the S3 batch delete throws", async () => {
      const key = `evidence/${reportId}/${photoKey}`;
      const otherEvidenceKey = `evidence/${otherReportId}/${otherKey}`;
      expire([
        { id: reportId, evidence: { evidenceS3Key: key } },
        { id: otherReportId, evidence: { evidenceS3Key: otherEvidenceKey } },
      ]);
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith([key, otherEvidenceKey]);
      expect(prisma.report.deleteMany).not.toHaveBeenCalled();
      expect(result).toMatchObject({ purgedReports: 0, purgedObjects: 0, purgeFailed: 2 });
    });

    describe("a copy whose row was never updated", () => {
      const evidenceS3Key = `evidence/${reportId}/${photoKey}`;
      const evidence = { reportId, evidenceS3Key: null, objectS3Key: photoKey };

      it("is deleted before its report, and only copies that a row named are counted", async () => {
        const files = await copyWithoutItsRow();
        expire([{ id: reportId, evidence }]);
        prisma.report.deleteMany.mockResolvedValue({ count: 1 });

        const result = await service.runEvidenceJob(now);

        expect(files).toEqual(new Set([photoKey]));
        expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeLessThan(
          prisma.report.deleteMany.mock.invocationCallOrder[0],
        );
        expect(result).toMatchObject({ purgedReports: 1, purgedObjects: 0, purgeFailed: 0 });
      });

      it.each([
        {
          failure: "refuses that file",
          answer: () => Promise.resolve({ deleted: [], failed: [{ key: evidenceS3Key, code: "InternalError" }] }),
        },
        { failure: "doesn't answer", answer: () => Promise.reject(new Error("s3 down")) },
      ])("keeps its report for the next run when S3 $failure", async ({ answer }) => {
        await copyWithoutItsRow();
        s3Service.deleteObjects.mockImplementation(answer);
        expire([{ id: reportId, evidence }]);

        const result = await service.runEvidenceJob(now);

        expect(prisma.report.deleteMany).not.toHaveBeenCalled();
        expect(result).toMatchObject({ purgedReports: 0, purgeFailed: 1 });
      });

      it("stays when a hold came before the report was locked", async () => {
        const files = await copyWithoutItsRow();
        prisma.report.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: reportId }] as never)
          .mockResolvedValueOnce([]);

        await service.runEvidenceJob(now);

        expect(files).toContain(evidenceS3Key);
        expect(prisma.report.deleteMany).not.toHaveBeenCalled();
      });
    });

    it("purges a closed report that has no evidence copy without calling S3", async () => {
      expire([{ id: reportId, evidence: null }]);
      prisma.report.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.report.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [reportId] } } });
      expect(result).toMatchObject({ purgedReports: 1, purgedObjects: 0, purgeFailed: 0 });
    });

    it("deletes nothing when nothing is past the window", async () => {
      prisma.report.count.mockResolvedValue(0);

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.report.deleteMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        retried: 0,
        quarantined: 0,
        purgedReports: 0,
        purgedObjects: 0,
        purgeFailed: 0,
        openOlderThanDays: 0,
        holdsLapsed: 0,
        closedTargetGone: 0,
      });
    });

    describe("the ceiling on OPEN reports", () => {
      const cutoff = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);

      it("closes OPEN reports past the retention window whose target is gone and that aren't held", async () => {
        prisma.report.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
          { id: reportId, targetType: "PHOTO" },
          { id: otherReportId, targetType: "MEMBER" },
        ] as never);
        prisma.report.updateMany.mockResolvedValue({ count: 1 });

        const result = await service.runEvidenceJob(now);

        expect(prisma.report.findMany).toHaveBeenCalledWith({
          where: {
            status: "OPEN",
            createdAt: { lt: cutoff },
            AND: [
              { OR: [{ holdUntil: null }, { holdUntil: { lt: now } }] },
              {
                OR: [
                  { targetType: "PHOTO", photoId: null },
                  { targetType: "MEMBER", reportedUserId: null },
                  { targetType: "EVENT", eventId: null },
                ],
              },
            ],
          },
          orderBy: { createdAt: "asc" },
          take: 50,
          select: { id: true, targetType: true },
        });
        expect(prisma.report.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [reportId] }, status: "OPEN" },
          data: { status: "TARGET_GONE", closedReason: "PHOTO_DELETED", closedByRole: "SYSTEM", resolvedAt: now },
        });
        expect(prisma.report.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [otherReportId] }, status: "OPEN" },
          data: { status: "TARGET_GONE", closedReason: "ACCOUNT_DELETED", closedByRole: "SYSTEM", resolvedAt: now },
        });
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: "report.retention.open_closed", closed: 2, audit: true }),
          expect.any(String),
        );
        // Closed today, so the retention window for its evidence starts today: nothing is purged yet.
        expect(prisma.report.deleteMany).not.toHaveBeenCalled();
        expect(result.closedTargetGone).toBe(2);
      });

      it("closes nothing when no abandoned report is found", async () => {
        const result = await service.runEvidenceJob(now);

        expect(prisma.report.updateMany).not.toHaveBeenCalled();
        expect(result.closedTargetGone).toBe(0);
      });
    });

    it("announces holds that ran out in the last day", async () => {
      prisma.report.findMany.mockResolvedValueOnce([
        { id: reportId, holdReason: "LAW_ENFORCEMENT" },
        { id: otherReportId, holdReason: "CHILD_SAFETY" },
      ] as never);

      const result = await service.runEvidenceJob(now);

      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: { holdUntil: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000), lte: now } },
        orderBy: { holdUntil: "asc" },
        select: { id: true, holdReason: true },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        {
          event: "report.hold.lapsed",
          lapsed: 2,
          reportIds: [reportId, otherReportId],
          holdReasons: ["LAW_ENFORCEMENT", "CHILD_SAFETY"],
          severity: "ticket",
          audit: true,
        },
        expect.any(String),
      );
      expect(result.holdsLapsed).toBe(2);
    });

    it("discards what is left of removed intimate images, and goes on with the purge when one throws", async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ reportId }, { reportId: otherReportId }]);
      expire([{ id: "expired", evidence: null }]);
      prisma.report.deleteMany.mockResolvedValue({ count: 1 });
      const discard = jest.spyOn(service, "discardImages").mockRejectedValueOnce(new Error("copies not removed"));

      const result = await service.runEvidenceJob(now);

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
        expect.any(String),
      );
      expect(discard.mock.calls).toEqual([
        [[reportId], now],
        [[otherReportId], now],
      ]);
      expect(result.purgedReports).toBe(1);
    });

    it("reports how many OPEN reports are over a week old, and never purges them", async () => {
      prisma.report.count.mockResolvedValue(4);

      const result = await service.runEvidenceJob(now);

      expect(prisma.report.count).toHaveBeenCalledWith({
        where: { status: "OPEN", createdAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      });
      expect(result.openOlderThanDays).toBe(4);
      expect(prisma.report.deleteMany).not.toHaveBeenCalled();
    });
  });
});
