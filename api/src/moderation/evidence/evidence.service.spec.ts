import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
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
  let identicalCopies: { removeCopies: jest.Mock; findReportsWithCopiesLeft: jest.Mock };
  let service: EvidenceService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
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
  });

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
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { id: "ev-1" },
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

  describe("discardImages", () => {
    it("deletes each evidence copy and forgets its objects, keeping the hash", async () => {
      const key = `evidence/${reportId}/${photoKey}`;
      prisma.reportEvidence.findMany.mockResolvedValue([
        { id: "ev-1", reportId, evidenceS3Key: key, objectS3Key: photoKey, sha256: "ab".repeat(32) },
      ] as never);

      await service.discardImages([reportId]);

      expect(s3Service.deleteObject).toHaveBeenCalledWith(key);
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { id: "ev-1" },
        data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
      });
    });

    it("touches only actioned intimate-image reports that aren't held", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([]);

      await service.discardImages([reportId, otherReportId], now);

      expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith({
        where: {
          reportId: { in: [reportId, otherReportId] },
          report: {
            reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
            status: "ACTIONED",
            OR: [{ holdUntil: null }, { holdUntil: { lt: now } }],
          },
        },
        select: { id: true, reportId: true, evidenceS3Key: true, objectS3Key: true, sha256: true },
      });
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
    });

    it("forgets the original of an image whose copy had failed but whose hash is known, so the copy is never retried", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([
        { id: "ev-1", reportId, evidenceS3Key: null, objectS3Key: photoKey, sha256: "ab".repeat(32) },
      ] as never);

      await service.discardImages([reportId], now);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { id: "ev-1" },
        data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
      });
    });

    describe("an image that could not be hashed", () => {
      const unhashed = (overrides: Record<string, unknown> = {}) =>
        prisma.reportEvidence.findMany.mockResolvedValue([
          { id: "ev-1", reportId, evidenceS3Key: null, objectS3Key: photoKey, sha256: null, ...overrides },
        ] as never);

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
        const evidenceS3Key = `evidence/${reportId}/${photoKey}`;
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

        expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
          where: { id: "ev-1" },
          data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
        });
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
      prisma.reportEvidence.findMany.mockResolvedValue([
        { id: "ev-1", reportId, evidenceS3Key: `evidence/${reportId}/x`, sha256: "ab".repeat(32) },
      ] as never);
      s3Service.deleteObject.mockRejectedValue(new Error("s3 down"));

      await service.discardImages([reportId]);

      expect(prisma.reportEvidence.update).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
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
      prisma.reportEvidence.count.mockResolvedValue(0);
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

    it("finishes the removal once a retried copy has recorded the hash: identical copies go, and the evidence", async () => {
      prisma.reportEvidence.findMany.mockResolvedValueOnce([{ id: "ev-1", reportId, objectS3Key: photoKey }] as never);
      const discard = jest.spyOn(service, "discardImages");

      await service.runEvidenceJob(now);

      expect(discard).toHaveBeenCalledWith([reportId]);
      expect(identicalCopies.removeCopies).toHaveBeenCalledWith([reportId], expect.any(Date));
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

    it("purges closed reports past the retention window that aren't held, objects first", async () => {
      // The lapsed-holds and ceiling lookups run first; they find nothing here.
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: reportId, evidence: { evidenceS3Key: `evidence/${reportId}/${photoKey}` } },
          { id: otherReportId, evidence: null },
        ] as never);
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
        select: { id: true, evidence: { select: { evidenceS3Key: true } } },
      });
      expect(s3Service.deleteObjects.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.report.deleteMany.mock.invocationCallOrder[0],
      );
      expect(prisma.report.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [reportId, otherReportId] } } });
      expect(result).toMatchObject({ purgedReports: 2, purgedObjects: 1, purgeFailed: 0 });
    });

    it("keeps a report whose evidence object couldn't be deleted, for the next run", async () => {
      const key = `evidence/${reportId}/${photoKey}`;
      // The lapsed-holds and ceiling lookups run first; they find nothing here.
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: reportId, evidence: { evidenceS3Key: key } },
          { id: otherReportId, evidence: null },
        ] as never);
      s3Service.deleteObjects.mockResolvedValue({ deleted: [], failed: [{ key, code: "InternalError" }] });
      prisma.report.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.runEvidenceJob(now);

      expect(prisma.report.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [otherReportId] } } });
      expect(result).toMatchObject({ purgedReports: 1, purgeFailed: 1 });
    });

    it("keeps every expired report when the S3 batch delete throws", async () => {
      const key = `evidence/${reportId}/${photoKey}`;
      const otherEvidenceKey = `evidence/${otherReportId}/${otherKey}`;
      // The lapsed-holds and ceiling lookups run first; they find nothing here.
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: reportId, evidence: { evidenceS3Key: key } },
          { id: otherReportId, evidence: { evidenceS3Key: otherEvidenceKey } },
        ] as never);
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith([key, otherEvidenceKey]);
      expect(prisma.report.deleteMany).not.toHaveBeenCalled();
      expect(result).toMatchObject({ purgedReports: 0, purgedObjects: 0, purgeFailed: 2 });
    });

    it("purges a closed report that has no evidence copy without calling S3", async () => {
      // The lapsed-holds and ceiling lookups run first; they find nothing here.
      prisma.report.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: reportId, evidence: null }] as never);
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

    it("announces holds that ran out in the last day, and discards an actioned intimate image's copy", async () => {
      const lapsedAt = new Date(now.getTime() - 60 * 60 * 1000);
      prisma.report.findMany.mockResolvedValueOnce([
        { id: reportId, eventId: null, holdReason: "LAW_ENFORCEMENT", holdUntil: lapsedAt },
        { id: otherReportId, eventId: null, holdReason: "CHILD_SAFETY", holdUntil: lapsedAt },
      ] as never);
      const discard = jest.spyOn(service, "discardImages").mockResolvedValue(undefined);

      const result = await service.runEvidenceJob(now);

      expect(prisma.report.findMany).toHaveBeenCalledWith({
        where: {
          OR: [
            { holdUntil: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000), lte: now } },
            {
              reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
              status: "ACTIONED",
              OR: [{ holdUntil: null }, { holdUntil: { lte: now } }],
              evidence: { is: { OR: [{ evidenceS3Key: { not: null } }, { objectS3Key: { not: null } }] } },
            },
          ],
        },
        orderBy: { holdUntil: "asc" },
        select: { id: true, eventId: true, holdReason: true, holdUntil: true },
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
      // discardImages keeps all but actioned intimate-image reports.
      expect(discard.mock.calls).toEqual([
        [[reportId], now],
        [[otherReportId], now],
      ]);
      expect(result.holdsLapsed).toBe(2);
    });

    // Whether a report with this hold passes the lookup's holdUntil filters.
    type HoldWhere = { holdUntil?: { gte?: Date; lte?: Date } | null; OR?: HoldWhere[] };
    const acceptsHold = ({ holdUntil: filter, OR }: HoldWhere, holdUntil: Date | null): boolean => {
      if (filter === null && holdUntil) return false;
      if (filter && !holdUntil) return false;
      if (filter?.gte && holdUntil! < filter.gte) return false;
      if (filter?.lte && holdUntil! > filter.lte) return false;
      return !OR || OR.some((branch) => acceptsHold(branch, holdUntil));
    };

    it.each([
      {
        // The hold ended three days ago: the runs in between did not happen.
        missed: "whose hold lapsed while the job did not run",
        holdReason: "LAW_ENFORCEMENT",
        holdUntil: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      },
      { missed: "that was never held and whose discard failed at the verdict", holdReason: null, holdUntil: null },
    ])("discards the evidence copy of an intimate image $missed, unannounced", async ({ holdReason, holdUntil }) => {
      const evidenceS3Key = `evidence/${reportId}/${photoKey}`;
      // Only the lapsed-holds lookup selects the hold's reason; the rest find nothing.
      prisma.report.findMany.mockImplementation(((args: { where: HoldWhere; select: { holdReason?: boolean } }) =>
        Promise.resolve(
          args.select.holdReason && acceptsHold(args.where, holdUntil)
            ? [{ id: reportId, eventId: null, holdReason, holdUntil }]
            : [],
        )) as never);
      // discardImages is the only lookup by report id; the failed-copy retry has no such filter.
      prisma.reportEvidence.findMany.mockImplementation(((args: { where?: { reportId?: unknown } }) =>
        Promise.resolve(
          args.where?.reportId ? [{ id: "ev-1", reportId, evidenceS3Key, sha256: "ab".repeat(32) }] : [],
        )) as never);

      const result = await service.runEvidenceJob(now);

      expect(s3Service.deleteObject).toHaveBeenCalledWith(evidenceS3Key);
      expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
        where: { id: "ev-1" },
        data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
      });
      // Only holds that ran out in the last day are announced and counted.
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.hold.lapsed" }),
        expect.any(String),
      );
      expect(result.holdsLapsed).toBe(0);
    });

    it("goes on with the other images and the purge when one discard throws", async () => {
      prisma.report.findMany
        .mockResolvedValueOnce([
          { id: reportId, eventId: null, holdReason: null, holdUntil: null },
          { id: otherReportId, eventId: null, holdReason: null, holdUntil: null },
        ] as never)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: "expired", evidence: null }] as never);
      prisma.report.deleteMany.mockResolvedValue({ count: 1 });
      const discard = jest.spyOn(service, "discardImages").mockRejectedValueOnce(new Error("copies not removed"));

      const result = await service.runEvidenceJob(now);

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.copy_failed", reportId }),
        expect.any(String),
      );
      expect(discard).toHaveBeenCalledWith([otherReportId], now);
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
