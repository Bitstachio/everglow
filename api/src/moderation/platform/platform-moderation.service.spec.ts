import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient, ReportHoldReason, ReportStatus } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { Readable } from "node:stream";
import { EvidenceService } from "../evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "../evidence/testing/evidence-service.mock";
import { PlatformModerationService } from "./platform-moderation.service";

describe("PlatformModerationService", () => {
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const eventId = "66666666-6666-6666-6666-666666666666";
  const moderatorId = "99999999-9999-9999-9999-999999999999";
  const otherModeratorId = "88888888-8888-8888-8888-888888888888";
  const DAY_MS = 24 * 60 * 60 * 1000;

  let prisma: DeepMockProxy<PrismaClient>;
  let s3Service: { getObjectStream: jest.Mock };
  let evidenceService: EvidenceServiceMock;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock };
  let service: PlatformModerationService;

  const report = (overrides: Record<string, unknown> = {}) => ({
    id: reportId,
    eventId,
    reason: "SPAM",
    status: "OPEN" as ReportStatus,
    holdUntil: null as Date | null,
    holdReason: null as ReportHoldReason | null,
    authorityReference: null as string | null,
    authorityReportedAt: null as Date | null,
    evidence: { objectS3Key: "photos/u/e/p", evidenceS3Key: null },
    ...overrides,
  });

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    s3Service = { getObjectStream: jest.fn() };
    evidenceService = buildEvidenceServiceMock();
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn() };
    service = new PlatformModerationService(
      prisma as unknown as PrismaService,
      s3Service as unknown as S3Service,
      evidenceService as unknown as EvidenceService,
      logger as unknown as PinoLogger,
    );
  });

  // What each filter finds is in test/db/platform-report-list.db.spec.ts.
  describe("listReports", () => {
    /** Answers the page and the caller's own reports apart, as the database would. */
    const databaseHolds = (reports: { id: string }[], own: { id: string }[] = []) => {
      prisma.report.findMany.mockImplementation(((query: Prisma.ReportFindManyArgs) => {
        if (!query.include) return Promise.resolve(own.map(({ id }) => ({ id })));
        return Promise.resolve(JSON.stringify(query.where).includes("notIn") ? reports : own);
      }) as never);
    };
    /** The query for the page itself. */
    const pageQuery = () =>
      prisma.report.findMany.mock.calls.map(([query]) => query!).find((query) => query.take === LIMIT + 1)!;
    const LIMIT = 2;

    it("lists the platform's OPEN reports, oldest first, with their evidence", async () => {
      databaseHolds([]);

      await service.listReports(moderatorId, { limit: LIMIT });

      expect(pageQuery()).toMatchObject({
        include: { evidence: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      expect(JSON.stringify(pageQuery().where)).toContain('{"queue":{"in":["PLATFORM"]}},{"status":{"in":["OPEN"]}');
    });

    it("continues after a cursor and returns nextCursor when more reports remain", async () => {
      const after = { createdAt: new Date("2026-10-01T00:00:00.000Z"), id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
      const rows = [1, 2, 3].map((day) => ({
        ...report(),
        id: `0000000${day}-0000-4000-8000-000000000000`,
        createdAt: new Date(`2026-10-0${day + 1}T00:00:00.000Z`),
      }));
      databaseHolds(rows);

      const page = await service.listReports(moderatorId, { cursor: encodeKeysetCursor(after), limit: LIMIT });

      expect(pageQuery().where).toEqual({
        AND: [
          expect.anything(),
          { OR: [{ createdAt: { gt: after.createdAt } }, { createdAt: after.createdAt, id: { gt: after.id } }] },
        ],
      });
      // The third row only says there is more: the next page starts after the second.
      expect(page).toEqual({ items: rows.slice(0, 2), aboutCaller: [], nextCursor: encodeKeysetCursor(rows[1]) });
    });

    it("logs which reports it showed, by id only", async () => {
      databaseHolds([report({ note: "Look at this" })]);

      await service.listReports(moderatorId, {});

      expect(logger.info).toHaveBeenCalledWith(
        { event: "report.listed", moderatorId, reportIds: [reportId], audit: true },
        expect.any(String),
      );
    });

    it("keeps the ones about the moderator apart, says whose turn it is, and doesn't count them as shown", async () => {
      const aboutThem = report({ id: "own-report", reportedUserId: moderatorId });
      const aboutBoth = report({
        id: "shared-report",
        targetType: "EVENT",
        reportedUserId: null,
        evidence: { subjectUserId: null },
      });
      databaseHolds([report()], [aboutThem, aboutBoth]);
      prisma.eventAccess.findMany.mockResolvedValue([
        { eventId, userId: moderatorId },
        { eventId, userId: otherModeratorId },
      ] as never);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: otherModeratorId }] as never);

      const page = await service.listReports(moderatorId, {});

      expect(page.items.map((item) => item.id)).toEqual([reportId]);
      expect(page.aboutCaller).toEqual([
        { report: aboutThem, waitsForAnotherModerator: true },
        { report: aboutBoth, waitsForAnotherModerator: false },
      ]);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.listed", reportIds: [reportId] }),
        expect.any(String),
      );
    });

    it("drops one that became theirs while the list was read, and logs nothing when it showed no report", async () => {
      databaseHolds([report({ reportedUserId: moderatorId })]);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: otherModeratorId }] as never);

      await expect(service.listReports(moderatorId, {})).resolves.toMatchObject({ items: [], aboutCaller: [] });

      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("openReport", () => {
    it("logs every look with the ids of the report, the event and the moderator, and nothing else", async () => {
      const opened = report({ reporterId: "a-reporter", note: "Look at this", reportedUserId: "a-member" });
      prisma.report.findUnique.mockResolvedValue(opened as never);

      await expect(service.openReport(reportId, moderatorId)).resolves.toEqual(opened);

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        { event: "report.viewed", reportId, eventId, moderatorId, ownCase: false, audit: true },
        expect.any(String),
      );
    });

    it("answers 404 for a report that doesn't exist, logging no look", async () => {
      prisma.report.findUnique.mockResolvedValue(null);

      await expect(service.openReport(reportId, moderatorId)).rejects.toBeInstanceOf(NotFoundException);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("a report about the moderator", () => {
    const now = new Date("2026-11-01T12:00:00.000Z");
    const holdUntil = new Date("2027-11-01T12:00:00.000Z");
    const actions: [string, string, () => Promise<unknown>][] = [
      ["opening it", "report.viewed", () => service.openReport(reportId, moderatorId)],
      ["looking at its evidence", "report.evidence.viewed", () => service.openEvidence(reportId, moderatorId, now)],
      [
        "holding it",
        "report.hold.set",
        () =>
          service.setHold(
            reportId,
            moderatorId,
            new Date(now.getTime() + DAY_MS),
            "LEGAL",
            report({ holdUntil, holdReason: "LEGAL" }),
            now,
          ),
      ],
      [
        "releasing its hold",
        "report.hold.released",
        () => service.releaseHold(reportId, moderatorId, report({ holdUntil, holdReason: "LEGAL" }), now),
      ],
      [
        "recording that it went to the authorities",
        "report.authority_report.recorded",
        () => service.recordAuthorityReport(reportId, moderatorId, "NCMEC-123", report(), now),
      ],
    ];

    beforeEach(() => {
      const aboutThem = report({
        targetType: "MEMBER",
        reportedUserId: moderatorId,
        holdUntil,
        holdReason: "LEGAL",
      });
      prisma.report.findUnique.mockResolvedValue(aboutThem as never);
      prisma.report.update.mockResolvedValue(aboutThem as never);
      s3Service.getObjectStream.mockResolvedValue({ body: Readable.from([]) });
    });

    it.each(actions)("leaves %s to another moderator, reading and changing nothing", async (_what, _event, act) => {
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: otherModeratorId }] as never);

      await expect(act()).rejects.toMatchObject({ code: "CANNOT_HANDLE_OWN_REPORT" });

      expect(prisma.report.update).not.toHaveBeenCalled();
      expect(s3Service.getObjectStream).not.toHaveBeenCalled();
      expect(evidenceService.discardImages).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("stays one when they no longer organize the event, or it is gone", async () => {
      prisma.report.findUnique.mockResolvedValue(
        report({ targetType: "EVENT", eventId: null, reportedUserId: null }) as never,
      );
      prisma.eventAccess.findMany.mockResolvedValue([]);
      prisma.reportFormerOrganizer.findMany.mockResolvedValue([{ reportId, userId: moderatorId }]);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: otherModeratorId }] as never);

      await expect(service.openReport(reportId, moderatorId)).rejects.toMatchObject({
        code: "CANNOT_HANDLE_OWN_REPORT",
      });
    });

    it.each(actions)("allows %s when nobody else can act, and logs it as their own case", async (_what, event, act) => {
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }] as never);

      await act();

      const calls = logger.info.mock.calls.concat(logger.warn.mock.calls) as [unknown][];
      const lines = calls.map(([line]) => line);
      expect(lines).toEqual([expect.objectContaining({ event, moderatorId, ownCase: true, audit: true })]);
    });
  });

  describe("openReport", () => {
    it("records the look before it answers", async () => {
      prisma.report.findUnique.mockResolvedValue(report() as never);

      await expect(service.openReport(reportId, moderatorId)).resolves.toMatchObject({ id: reportId });

      expect(prisma.adminAuditEntry.create).toHaveBeenCalledWith({
        data: { action: "REPORT_VIEWED", actorId: moderatorId, reportId, eventId, ownCase: false },
      });
    });

    it("keeps the report shut when the look can't be recorded", async () => {
      prisma.report.findUnique.mockResolvedValue(report() as never);
      prisma.adminAuditEntry.create.mockRejectedValue(new Error("no database"));

      await expect(service.openReport(reportId, moderatorId)).rejects.toThrow("no database");
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("openEvidence", () => {
    const now = new Date("2026-11-01T12:00:00.000Z");
    const body = Readable.from([Buffer.from("jpeg")]);

    beforeEach(() => {
      s3Service.getObjectStream.mockResolvedValue({ body, contentType: "image/jpeg", contentLength: 4 });
    });

    it("streams the evidence copy once there is one, and logs every look with the moderator", async () => {
      prisma.report.findUnique.mockResolvedValue(
        report({ evidence: { objectS3Key: null, evidenceS3Key: `evidence/${reportId}/photos/u/e/p` } }) as never,
      );

      await expect(service.openEvidence(reportId, moderatorId, now)).resolves.toEqual({
        body,
        contentType: "image/jpeg",
        contentLength: 4,
      });
      expect(s3Service.getObjectStream).toHaveBeenCalledWith(`evidence/${reportId}/photos/u/e/p`);
      expect(logger.warn).toHaveBeenCalledWith(
        {
          event: "report.evidence.viewed",
          reportId,
          eventId,
          moderatorId,
          reason: "SPAM",
          status: "OPEN",
          quarantined: true,
          severity: "ticket",
          ownCase: false,
          audit: true,
        },
        expect.any(String),
      );
    });

    it("records the look before it hands the image out", async () => {
      prisma.report.findUnique.mockResolvedValue(report() as never);

      await service.openEvidence(reportId, moderatorId, now);

      expect(prisma.adminAuditEntry.create).toHaveBeenCalledWith({
        data: { action: "REPORT_EVIDENCE_VIEWED", actorId: moderatorId, reportId, eventId, ownCase: false },
      });
    });

    it("keeps the image shut, and closes it, when the look can't be recorded", async () => {
      const unseen = Readable.from([Buffer.from("jpeg")]);
      s3Service.getObjectStream.mockResolvedValue({ body: unseen });
      prisma.report.findUnique.mockResolvedValue(report() as never);
      prisma.adminAuditEntry.create.mockRejectedValue(new Error("no database"));

      await expect(service.openEvidence(reportId, moderatorId, now)).rejects.toThrow("no database");

      expect(unseen.destroyed).toBe(true);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("survives an image that breaks off while the look is being recorded", async () => {
      const broken = Readable.from([Buffer.from("jpeg")]);
      s3Service.getObjectStream.mockResolvedValue({ body: broken });
      prisma.report.findUnique.mockResolvedValue(report() as never);
      prisma.adminAuditEntry.create.mockImplementation((() => {
        broken.destroy(new Error("connection reset"));
        // Past the tick the stream reports its error on.
        return new Promise((resolve) => setImmediate(resolve));
      }) as never);

      const evidence = await service.openEvidence(reportId, moderatorId, now);

      expect(evidence.body.destroyed).toBe(true);
    });

    it("streams the live object while there is no copy yet", async () => {
      prisma.report.findUnique.mockResolvedValue(report() as never);

      await service.openEvidence(reportId, moderatorId, now);

      expect(s3Service.getObjectStream).toHaveBeenCalledWith("photos/u/e/p");
    });

    it("pages when the report is about child safety", async () => {
      prisma.report.findUnique.mockResolvedValue(report({ reason: "CHILD_SAFETY" }) as never);

      await service.openEvidence(reportId, moderatorId, now);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.evidence.viewed", severity: "page" }),
        expect.any(String),
      );
    });

    it("refuses a closed report that isn't held with 403 EVIDENCE_REPORT_CLOSED, reading nothing", async () => {
      prisma.report.findUnique.mockResolvedValue(
        report({ status: "ACTIONED", holdUntil: new Date(now.getTime() - DAY_MS) }) as never,
      );

      await expect(service.openEvidence(reportId, moderatorId, now)).rejects.toMatchObject({
        response: { code: "EVIDENCE_REPORT_CLOSED" },
      });
      expect(s3Service.getObjectStream).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("opens a closed report while it is held", async () => {
      prisma.report.findUnique.mockResolvedValue(
        report({ status: "ACTIONED", holdUntil: new Date(now.getTime() + DAY_MS) }) as never,
      );

      await expect(service.openEvidence(reportId, moderatorId, now)).resolves.toMatchObject({ body });
    });

    it("answers 404 EVIDENCE_NOT_AVAILABLE when the report has no object", async () => {
      prisma.report.findUnique.mockResolvedValue(report({ evidence: null }) as never);

      await expect(service.openEvidence(reportId, moderatorId, now)).rejects.toMatchObject({
        response: { code: "EVIDENCE_NOT_AVAILABLE" },
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("answers 404 EVIDENCE_NOT_AVAILABLE when the object is gone from S3, logging no look", async () => {
      prisma.report.findUnique.mockResolvedValue(report() as never);
      s3Service.getObjectStream.mockResolvedValue(null);

      await expect(service.openEvidence(reportId, moderatorId, now)).rejects.toMatchObject({
        response: { code: "EVIDENCE_NOT_AVAILABLE" },
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("answers 404 for a report that doesn't exist", async () => {
      prisma.report.findUnique.mockResolvedValue(null);

      await expect(service.openEvidence(reportId, moderatorId, now)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("falls back to the snapshot's content type, then application/octet-stream, when S3 gives none", async () => {
      s3Service.getObjectStream.mockResolvedValue({ body, contentType: undefined, contentLength: undefined });
      prisma.report.findUnique.mockResolvedValue(
        report({ evidence: { objectS3Key: "photos/u/e/p", evidenceS3Key: null, contentType: "image/png" } }) as never,
      );

      await expect(service.openEvidence(reportId, moderatorId, now)).resolves.toEqual({
        body,
        contentType: "image/png",
        contentLength: null,
      });

      prisma.report.findUnique.mockResolvedValue(
        report({ evidence: { objectS3Key: "photos/u/e/p", evidenceS3Key: null, contentType: null } }) as never,
      );

      await expect(service.openEvidence(reportId, moderatorId, now)).resolves.toMatchObject({
        contentType: "application/octet-stream",
      });
    });
  });

  describe("holds", () => {
    const now = new Date("2026-11-01T12:00:00.000Z");
    const held = report({ holdUntil: new Date("2027-01-01T00:00:00.000Z"), holdReason: "LEGAL" });

    beforeEach(() => {
      prisma.report.findUnique.mockResolvedValue(held as never);
      prisma.report.update.mockResolvedValue(report() as never);
    });

    it("sets and releases a hold, logging both", async () => {
      const until = new Date("2028-01-01T00:00:00.000Z");

      await service.setHold(reportId, moderatorId, until, "LEGAL", held, now);
      await service.releaseHold(reportId, moderatorId, held, now);

      expect(prisma.report.update).toHaveBeenNthCalledWith(1, {
        where: { id: reportId },
        data: { holdUntil: until, holdReason: "LEGAL" },
      });
      expect(prisma.report.update).toHaveBeenNthCalledWith(2, {
        where: { id: reportId },
        data: { holdUntil: null, holdReason: null },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.hold.released", reportId, moderatorId, keptUntil: null }),
        expect.any(String),
      );
    });

    it.each([
      ["in the past", new Date(now.getTime() - DAY_MS)],
      ["now", now],
      ["more than 3 years away", new Date("2029-11-02T12:00:00.000Z")],
    ])("refuses a hold %s with 400, changing nothing", async (_, until) => {
      await expect(service.setHold(reportId, moderatorId, until, "LEGAL", held, now)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.report.update).not.toHaveBeenCalled();
    });

    it("accepts a hold exactly 3 years away", async () => {
      const until = new Date("2029-11-01T12:00:00.000Z");

      await service.setHold(reportId, moderatorId, until, "LEGAL", held, now);

      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { holdUntil: until, holdReason: "LEGAL" } }),
      );
    });

    it("never holds a report sent to the authorities for less than a year from the submission", async () => {
      const authorityReportedAt = new Date("2026-10-01T00:00:00.000Z");
      const shown = report({ authorityReportedAt });
      prisma.report.findUnique.mockResolvedValue(shown as never);

      await service.setHold(reportId, moderatorId, new Date("2026-12-01T00:00:00.000Z"), "LAW_ENFORCEMENT", shown, now);

      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { holdUntil: new Date(authorityReportedAt.getTime() + 365 * DAY_MS), holdReason: "LAW_ENFORCEMENT" },
        }),
      );
    });

    it("releases a report sent to the authorities down to its preservation date, and discards nothing", async () => {
      const authorityReportedAt = new Date("2026-10-01T00:00:00.000Z");
      const preservedUntil = new Date(authorityReportedAt.getTime() + 365 * DAY_MS);
      const shown = report({
        authorityReportedAt,
        holdUntil: new Date("2028-01-01T00:00:00.000Z"),
        holdReason: "LEGAL",
      });
      prisma.report.findUnique.mockResolvedValue(shown as never);

      await service.releaseHold(reportId, moderatorId, shown, now);

      expect(prisma.report.update).toHaveBeenCalledWith({
        where: { id: reportId },
        data: { holdUntil: preservedUntil, holdReason: "LEGAL" },
      });
      expect(evidenceService.discardImages).not.toHaveBeenCalled();
    });

    it("clears the hold and discards when the authority preservation date has already passed", async () => {
      // Sent to the authorities more than a year ago: the preservation the law asks for is over.
      const authorityReportedAt = new Date("2025-10-01T00:00:00.000Z");
      const shown = { ...held, authorityReportedAt };
      prisma.report.findUnique.mockResolvedValue(shown as never);

      await service.releaseHold(reportId, moderatorId, shown, now);

      expect(prisma.report.update).toHaveBeenCalledWith({
        where: { id: reportId },
        data: { holdUntil: null, holdReason: null },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "report.hold.released", keptUntil: null }),
        "Report hold released",
      );
      expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId], now);
    });

    it("discards an actioned intimate image's evidence copy as soon as its hold is released", async () => {
      await service.releaseHold(reportId, moderatorId, held, now);

      // discardImages itself keeps everything but actioned intimate-image reports.
      expect(evidenceService.discardImages).toHaveBeenCalledWith([reportId], now);
    });
  });

  describe("recordAuthorityReport", () => {
    const submittedAt = new Date("2026-10-06T00:00:00.000Z");

    it("stores the reference and holds a child-safety report a year from the submission", async () => {
      prisma.report.findUnique.mockResolvedValue(report({ reason: "CHILD_SAFETY" }) as never);
      prisma.report.update.mockResolvedValue(report() as never);

      await service.recordAuthorityReport(reportId, moderatorId, "CT-123", report(), submittedAt);

      expect(prisma.report.update).toHaveBeenCalledWith({
        where: { id: reportId },
        data: {
          authorityReference: "CT-123",
          authorityReportedAt: submittedAt,
          holdUntil: new Date(submittedAt.getTime() + 365 * DAY_MS),
          holdReason: "CHILD_SAFETY",
        },
        include: { evidence: true },
      });
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain("CT-123");
    });

    it("keeps a longer hold, and records any other reason as law enforcement", async () => {
      const later = new Date("2030-01-01T00:00:00.000Z");
      prisma.report.findUnique.mockResolvedValue(report({ reason: "HARASSMENT", holdUntil: later }) as never);
      prisma.report.update.mockResolvedValue(report() as never);

      await service.recordAuthorityReport(reportId, moderatorId, "PD-9", report(), submittedAt);

      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            authorityReference: "PD-9",
            authorityReportedAt: submittedAt,
            holdUntil: later,
            holdReason: "LAW_ENFORCEMENT",
          },
        }),
      );
    });

    it("extends a shorter hold to a year from the submission: max(existing, submission + 365 days)", async () => {
      const shorter = new Date(submittedAt.getTime() + 30 * DAY_MS);
      prisma.report.findUnique.mockResolvedValue(report({ reason: "CHILD_SAFETY", holdUntil: shorter }) as never);
      prisma.report.update.mockResolvedValue(report() as never);

      await service.recordAuthorityReport(reportId, moderatorId, "CT-7", report(), submittedAt);

      expect(prisma.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ holdUntil: new Date(submittedAt.getTime() + 365 * DAY_MS) }) as unknown,
        }),
      );
    });

    describe("against the server clock", () => {
      const serverNow = new Date("2026-11-01T12:00:00.000Z");
      const FIVE_MINUTES_MS = 5 * 60 * 1000;

      beforeEach(() => {
        jest.useFakeTimers({ now: serverNow, doNotFake: ["nextTick", "setImmediate"] });
        prisma.report.findUnique.mockResolvedValue(report({ reason: "CHILD_SAFETY" }) as never);
        prisma.report.update.mockResolvedValue(report() as never);
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it("defaults submittedAt to now when it is left out", async () => {
        await service.recordAuthorityReport(reportId, moderatorId, "CT-1", report());

        expect(prisma.report.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              authorityReportedAt: serverNow,
              holdUntil: new Date(serverNow.getTime() + 365 * DAY_MS),
            }) as unknown,
          }),
        );
      });

      it("accepts a submittedAt up to five minutes ahead of the server clock", async () => {
        const fastClock = new Date(serverNow.getTime() + FIVE_MINUTES_MS);

        await service.recordAuthorityReport(reportId, moderatorId, "CT-2", report(), fastClock);

        expect(prisma.report.update).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ authorityReportedAt: fastClock }) as unknown }),
        );

        prisma.report.update.mockClear();
        const tooFast = new Date(serverNow.getTime() + FIVE_MINUTES_MS + 1000);

        await expect(
          service.recordAuthorityReport(reportId, moderatorId, "CT-3", report(), tooFast),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.report.update).not.toHaveBeenCalled();
      });
    });

    it("refuses a submission date in the future with 400, changing nothing", async () => {
      const tomorrow = new Date(Date.now() + DAY_MS);

      await expect(
        service.recordAuthorityReport(reportId, moderatorId, "CT-8", report(), tomorrow),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.report.update).not.toHaveBeenCalled();
    });
  });

  describe("liftReview", () => {
    const underReviewAt = new Date("2026-11-01T12:00:00.000Z");
    const shown = { underReviewAt, loss: { photos: 0, event: false } };
    // Its gallery is open and someone is in it, so ending the review deletes nothing.
    const underReview = {
      underReviewAt,
      suspendedAt: null,
      galleryOpensAt: new Date("2026-01-01T00:00:00.000Z"),
      galleryClosesAt: null,
      galleryClosedAt: null,
      _count: { eventAccesses: 1 },
    };

    beforeEach(() => {
      prisma.report.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([]);
    });

    it("leaves the review to another moderator when the caller organizes the event", async () => {
      prisma.event.findUnique.mockResolvedValue(underReview as never);
      prisma.eventAccess.findMany.mockResolvedValue([{ userId: moderatorId }] as never);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }, { id: "another-moderator" }] as never);

      await expect(service.liftReview(eventId, moderatorId, shown)).rejects.toMatchObject({
        response: { code: "CANNOT_DECIDE_OWN_CASE" },
      });
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it("lifts it for an organizer who is the only moderator, and logs that it is their own case", async () => {
      prisma.event.findUnique.mockResolvedValue(underReview as never);
      prisma.eventAccess.findMany.mockResolvedValue([{ userId: moderatorId }] as never);
      prisma.user.findMany.mockResolvedValue([{ id: moderatorId }] as never);

      await service.liftReview(eventId, moderatorId, shown);

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.review.lifted", moderatorId, ownCase: true }),
        expect.any(String),
      );
    });

    it("clears the review and logs it", async () => {
      prisma.event.findUnique.mockResolvedValue(underReview as never);

      await service.liftReview(eventId, moderatorId, shown);

      expect(prisma.event.update).toHaveBeenCalledWith({
        where: { id: eventId },
        data: { underReviewAt: null },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.review.lifted", eventId, moderatorId, ownCase: false }),
        expect.any(String),
      );
    });

    it("changes nothing for an event the page showed without a review", async () => {
      prisma.event.findUnique.mockResolvedValue({ ...underReview, underReviewAt: null } as never);

      await service.liftReview(eventId, moderatorId, { ...shown, underReviewAt: null });

      expect(prisma.event.update).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("answers 404 for an event that doesn't exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await expect(service.liftReview(eventId, moderatorId, shown)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
