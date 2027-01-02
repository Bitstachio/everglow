/**
 * What the daily evidence job makes of a copy that failed, against a real
 * Postgres and an S3 whose copy answers as told. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * The job looks at every report in the database, so assertions only look at
 * this suite's.
 */
import { randomUUID } from "crypto";
import { ReportReason, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { FAILED_EVIDENCE_COPIES } from "src/moderation/evidence/evidence.constants";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { S3SourceGoneError } from "src/sdk/aws/s3/s3.service";
import { cleanUp, createModerator, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|evidencecopies|";

describeDbSuite("evidence copies")("a failed evidence copy, against Postgres", () => {
  const prisma = newClient();
  const settings: Record<string, number> = {
    "moderation.evidenceJobBatchSize": 500,
    "moderation.reportRetentionDays": 365,
  };
  const s3Down = () => Promise.reject(new Error("s3 down"));
  const reportIds: string[] = [];
  let s3: Record<"copyObject" | "headObject" | "getObjectStream" | "deleteObject" | "deleteObjects", jest.Mock>;
  let logger: ReturnType<typeof quietLogger>;
  let evidence: EvidenceService;
  let platform: PlatformModerationService;
  let key: string;
  let reportId: string;

  /** A report whose photo was deleted while S3 was down. */
  const newReport = async (reason: ReportReason, status: ReportStatus) => {
    key = `photos/u/e/${randomUUID()}`;
    const { id } = await prisma.report.create({
      data: {
        eventTitle: "Db test",
        targetType: ReportTargetType.PHOTO,
        reason,
        status,
        resolvedAt: status === ReportStatus.OPEN ? null : new Date(),
        evidence: { create: { objectS3Key: key } },
      },
    });
    reportIds.push(id);
    s3.copyObject.mockImplementation(s3Down);
    await expect(evidence.preserveBeforeDelete([key])).resolves.toEqual({ deletable: [], retained: [key] });
    reportId = id;
  };
  const row = () => prisma.reportEvidence.findUniqueOrThrow({ where: { reportId } });
  const waitsForAnotherTry = async () =>
    (await prisma.reportEvidence.count({ where: { reportId, ...FAILED_EVIDENCE_COPIES } })) === 1;
  const triesToCopy = () => s3.copyObject.mock.calls.filter(([source]) => source === key).length;
  const alerts = () =>
    (logger.error.mock.calls as [{ event?: string; reportId?: string }][]).filter(
      ([line]) => line.event === "report.evidence.copy_failed" && line.reportId === reportId,
    ).length;

  beforeEach(() => {
    s3 = {
      copyObject: jest.fn(),
      headObject: jest.fn().mockResolvedValue({ exists: false }),
      getObjectStream: jest.fn().mockResolvedValue(null),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
    };
    logger = quietLogger();
    const copies = {
      removeCopies: jest.fn().mockResolvedValue([]),
      findReportsWithCopiesLeft: jest.fn().mockResolvedValue([]),
    };
    evidence = new EvidenceService(
      prisma as never,
      s3 as never,
      { getOrThrow: (name: string) => settings[name] } as never,
      logger as never,
      copies as never,
    );
    platform = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);
  });

  afterEach(async () => {
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(prisma, [], SUB_PREFIX);
  });

  afterAll(() => prisma.$disconnect());

  it("is given up once its original is gone: one last alert, no more tries, and staff see that there is none", async () => {
    await newReport(ReportReason.SPAM, ReportStatus.OPEN);
    expect(await waitsForAnotherTry()).toBe(true);
    s3.copyObject.mockImplementation(() => Promise.reject(new S3SourceGoneError(key)));
    s3.copyObject.mockClear();
    logger.error.mockClear();

    await evidence.runEvidenceJob();
    await evidence.runEvidenceJob();

    expect(triesToCopy()).toBe(1);
    expect(alerts()).toBe(1);
    expect(await waitsForAnotherTry()).toBe(false);
    expect(await row()).toMatchObject({ evidenceS3Key: null, objectS3Key: key, quarantinedAt: null });
    expect(s3.deleteObjects).toHaveBeenCalledWith(expect.arrayContaining([key]));
    const moderator = await createModerator(prisma, SUB_PREFIX);
    await expect(platform.openEvidence(reportId, moderator.id)).rejects.toMatchObject({
      code: "EVIDENCE_NOT_AVAILABLE",
    });
  });

  it("is tried again every day while S3 is down, and made once S3 is back", async () => {
    await newReport(ReportReason.SPAM, ReportStatus.OPEN);
    s3.copyObject.mockClear();

    await evidence.runEvidenceJob();
    await evidence.runEvidenceJob();
    expect(triesToCopy()).toBe(2);
    expect(await waitsForAnotherTry()).toBe(true);
    expect(s3.deleteObjects).not.toHaveBeenCalledWith(expect.arrayContaining([key]));

    s3.copyObject.mockResolvedValue({ sha256: null });
    await evidence.runEvidenceJob();
    expect(await waitsForAnotherTry()).toBe(false);
    expect(await row()).toMatchObject({ evidenceS3Key: `evidence/${reportId}/${key}` });
  });

  it("still clears a removed intimate image that is gone", async () => {
    await newReport(ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, ReportStatus.ACTIONED);
    s3.copyObject.mockImplementation(() => Promise.reject(new S3SourceGoneError(key)));

    await evidence.runEvidenceJob();

    expect(await row()).toMatchObject({ evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null });
  });
});
