import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  AdminAuditAction,
  AdminAuditEntry,
  Prisma,
  Report,
  ReportHoldReason,
  ReportReason,
  ReportStatus,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { Readable } from "node:stream";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { ALERT_EVENTS, ALERT_SEVERITY } from "src/common/logging/alert-events.constants";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import {
  KEYSET_ORDER_BY_OLDEST,
  KeysetPage,
  keysetAfterOldest,
  toKeysetPage,
} from "src/common/pagination/keyset-cursor";
import { PrismaService } from "src/prisma/prisma.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { recordAdminAction } from "../admin-audit";
import { EvidenceService } from "../evidence/evidence.service";
import { CHILD_SAFETY_HOLD_DAYS } from "../moderation.constants";
import { assertNotAboutModerator, assertNotOwnEvent, findReportIdsAbout, findReportsAbout } from "../own-case";
import { lockEventReports } from "../report-closure";
import { ListPlatformReportsQueryDto } from "./dto/list-platform-reports-query.dto";
import { eventHasAnotherCover } from "./event-covers";
import { eventLossAfter } from "./event-loss";
import { lockEvent, ShownReview, whoEndedReview } from "./event-state";
import { matchingAboutCaller, matchingReports, statusesOf } from "./platform-report-filters";
import {
  PlatformReportSort,
  RECENTLY_CLOSED_ORDER_BY,
  TIME_LEFT_SELECT,
  assertSortFits,
  pageByTimeLeft,
  recentlyClosedAfter,
  recentlyClosedCursor,
} from "./platform-report-order";
import { PlatformReportPage, ReportWithEvidence } from "./platform-report.mapper";
import { assertAsShown, assertNoMoreLost, findLastAction, isAlready } from "./shown-state";

/** The furthest ahead a moderator may set a hold (docs/moderation.md §7). */
export const MAX_HOLD_YEARS = 3;

/** Reported content on its way to a moderator (openEvidence). */
export interface EvidenceStream {
  body: Readable;
  contentType: string;
  contentLength: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// How far ahead of the API's clock a submission time may be, for a moderator
// whose own clock runs a little fast.
const SUBMITTED_AT_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** The day a report sent to the authorities may be purged at the earliest: a year after the submission. */
export const authorityPreservedUntil = (authorityReportedAt: Date): Date =>
  new Date(authorityReportedAt.getTime() + CHILD_SAFETY_HOLD_DAYS * DAY_MS);

/** max() of two optional dates: a hold only ever grows by this rule. */
const laterOf = (current: Date | null, floor: Date): Date => (current && current > floor ? current : floor);

/** Whether the retention purge would skip the report now. */
const isHeld = (report: { holdUntil: Date | null }, now: Date): boolean =>
  report.holdUntil !== null && report.holdUntil > now;

type HoldState = Pick<Report, "status" | "holdUntil" | "holdReason" | "authorityReportedAt">;
/** As a page showed it. A date that is left out was shown as empty. */
type ShownHold = Omit<HoldState, "authorityReportedAt"> & Partial<Pick<HoldState, "authorityReportedAt">>;
type AuthorityState = Pick<Report, "authorityReference" | "authorityReportedAt">;

const VERDICTS = [
  AdminAuditAction.REPORT_DISMISSED,
  AdminAuditAction.REPORT_PHOTO_REMOVED,
  AdminAuditAction.REPORT_MEMBER_REMOVED,
];
const HOLD_CHANGES = [
  AdminAuditAction.REPORT_HOLD_SET,
  AdminAuditAction.REPORT_HOLD_RELEASED,
  AdminAuditAction.REPORT_AUTHORITY_REPORTED,
];

const holdStateOf = ({ status, holdUntil, holdReason, authorityReportedAt }: Report): HoldState => ({
  status,
  holdUntil,
  holdReason,
  authorityReportedAt,
});

/**
 * Who changed what a decision about a hold depends on. Only moderators change
 * a hold. A report can also be closed by its organizers, or by a verdict on
 * another report, and then nobody is named.
 */
const whoChangedHold =
  (tx: Prisma.TransactionClient, reportId: string) =>
  (changed: (keyof HoldState)[]): Promise<AdminAuditEntry | null> =>
    findLastAction(tx, { reportId }, changed.some((field) => field !== "status") ? HOLD_CHANGES : VERDICTS);

/**
 * What platform moderators do besides giving verdicts, which ReportsService
 * owns so that both queues close reports the same way (docs/moderation.md §8).
 * Every action is audit-logged with the moderator's id, and kept in the
 * permanent audit log (recordAdminAction). A report about the moderator stays
 * shut to them while another one can act on it (assertNotAboutModerator).
 */
@Injectable()
export class PlatformModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3Service,
    private readonly evidenceService: EvidenceService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Reports across events, in the order asked for: the platform's OPEN ones,
   * oldest first, unless asked otherwise. The ones about the moderator are in no page. They come apart
   * with the first one, without their details, even when nobody else can act:
   * they open on their own page, which logs it.
   */
  async listReports(moderatorId: string, query: ListPlatformReportsQueryDto): Promise<PlatformReportPage> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    assertSortFits(query.sort ?? PlatformReportSort.OLDEST, statusesOf(query), query.cursor);
    const aboutCaller = await findReportIdsAbout(this.prisma, moderatorId);
    const [page, own] = await Promise.all([
      this.findPage(matchingReports(query, aboutCaller), query, limit),
      this.findAboutCaller(query, aboutCaller),
    ]);
    // Asked again of what was read: one may have become theirs since the ids were.
    const aboutThem = await findReportsAbout(this.prisma, moderatorId, [...page.items, ...own]);
    const items = page.items.filter((report) => !aboutThem.has(report.id));
    if (items.length > 0) {
      this.logger.info(
        { event: "report.listed", moderatorId, reportIds: items.map((report) => report.id), audit: true },
        "A moderator listed reports",
      );
    }
    return {
      items,
      aboutCaller: own.map((report) => ({
        report,
        waitsForAnotherModerator: aboutThem.get(report.id) ?? false,
      })),
      nextCursor: page.nextCursor,
    };
  }

  private async findPage(
    matching: Prisma.ReportWhereInput,
    { sort, cursor }: ListPlatformReportsQueryDto,
    limit: number,
  ): Promise<KeysetPage<ReportWithEvidence>> {
    if (sort === PlatformReportSort.TIME_LEFT) {
      // Every match, not a page of them: what is urgent can't be asked of the
      // database (pageByTimeLeft). OPEN reports are few, and these rows small.
      const open = await this.prisma.report.findMany({ where: matching, select: TIME_LEFT_SELECT });
      const { ids, nextCursor } = pageByTimeLeft(open, cursor, limit);
      const rows = await this.prisma.report.findMany({ where: { id: { in: ids } }, include: { evidence: true } });
      const byId = new Map(rows.map((report) => [report.id, report]));
      return { items: ids.flatMap((id) => byId.get(id) ?? []), nextCursor };
    }
    if (sort === PlatformReportSort.RECENTLY_CLOSED) {
      const reports = await this.prisma.report.findMany({
        where: { AND: [matching, ...recentlyClosedAfter(cursor)] },
        include: { evidence: true },
        orderBy: RECENTLY_CLOSED_ORDER_BY,
        take: limit + 1,
      });
      const items = reports.slice(0, limit);
      return { items, nextCursor: reports.length > limit ? recentlyClosedCursor(items[items.length - 1]) : null };
    }
    const reports = await this.prisma.report.findMany({
      where: { AND: [matching, ...keysetAfterOldest(cursor)] },
      include: { evidence: true },
      orderBy: KEYSET_ORDER_BY_OLDEST,
      take: limit + 1,
    });
    return toKeysetPage(reports, limit);
  }

  /** The matching reports about the caller, on the first page. A moderator has few, if any. */
  private async findAboutCaller(
    query: ListPlatformReportsQueryDto,
    reportIds: string[],
  ): Promise<ReportWithEvidence[]> {
    const where = matchingAboutCaller(query, reportIds);
    if (query.cursor || !where || reportIds.length === 0) return [];
    return this.prisma.report.findMany({
      where,
      include: { evidence: true },
      orderBy: KEYSET_ORDER_BY_OLDEST,
      take: MAX_PAGE_SIZE,
    });
  }

  /** Opens a report with who filed it and what they wrote, once who looked is recorded (`report.viewed`). */
  async openReport(reportId: string, moderatorId: string): Promise<ReportWithEvidence> {
    const report = await this.getReport(reportId);
    const ownCase = await assertNotAboutModerator(this.prisma, moderatorId, report);
    await recordAdminAction(this.prisma, {
      action: "REPORT_VIEWED",
      actorId: moderatorId,
      reportId,
      eventId: report.eventId,
      ownCase,
    });
    this.logger.info(
      { event: "report.viewed", reportId, eventId: report.eventId, moderatorId, ownCase, audit: true },
      "A moderator opened a report",
    );
    return report;
  }

  /** The report for the answer to an action that was already allowed and logged; openReport is for looking. */
  async getReport(reportId: string): Promise<ReportWithEvidence> {
    const report = await this.prisma.report.findUnique({ where: { id: reportId }, include: { evidence: true } });
    if (!report) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId));
    return report;
  }

  /**
   * Opens what the report is about for a moderator to look at: its evidence
   * copy once there is one, the live object before that. The bytes go through
   * the API instead of a URL that could be forwarded, so each look is one
   * request by one moderator, logged as `report.evidence.viewed`, which pages
   * for a child-safety report (docs/photo-privacy.md, docs/moderation.md §8).
   * The look is in the audit log before a byte is handed out; when it can't be
   * saved, the image stays shut.
   * A closed report's evidence opens only while it is held: once decided,
   * there is nothing left to judge.
   */
  async openEvidence(reportId: string, moderatorId: string, now: Date = new Date()): Promise<EvidenceStream> {
    const report = await this.getReport(reportId);
    const ownCase = await assertNotAboutModerator(this.prisma, moderatorId, report);
    if (report.status !== ReportStatus.OPEN && !isHeld(report, now)) {
      throw new ApiException("EVIDENCE_REPORT_CLOSED", { reportId });
    }
    const key = report.evidence?.evidenceS3Key ?? report.evidence?.objectS3Key;
    if (!key) throw new ApiException("EVIDENCE_NOT_AVAILABLE", { reportId });

    const object = await this.s3Service.getObjectStream(key);
    if (!object) throw new ApiException("EVIDENCE_NOT_AVAILABLE", { reportId });
    // Nothing reads the stream until the entry is saved, and a stream that
    // fails with nobody listening would end the process. The reader still
    // finds it closed.
    object.body.on("error", () => undefined);
    try {
      await recordAdminAction(this.prisma, {
        action: "REPORT_EVIDENCE_VIEWED",
        actorId: moderatorId,
        reportId,
        eventId: report.eventId,
        ownCase,
      });
    } catch (error) {
      object.body.destroy();
      throw error;
    }

    this.logger.warn(
      {
        event: ALERT_EVENTS.REPORT_EVIDENCE_VIEWED,
        reportId,
        eventId: report.eventId,
        moderatorId,
        reason: report.reason,
        status: report.status,
        quarantined: report.evidence?.evidenceS3Key != null,
        severity: report.reason === ReportReason.CHILD_SAFETY ? ALERT_SEVERITY.PAGE : ALERT_SEVERITY.TICKET,
        ownCase,
        audit: true,
      },
      "A moderator opened reported content",
    );
    return {
      body: object.body,
      contentType: object.contentType ?? report.evidence?.contentType ?? "application/octet-stream",
      contentLength: object.contentLength ?? null,
    };
  }

  /**
   * Keeps a report and its evidence past the retention window, until `until`:
   * a time in the future, at most MAX_HOLD_YEARS away. A report sent to the
   * authorities is never held for less than a year from the submission. It
   * replaces the hold before it, so it holds only for what the page showed
   * (assertAsShown).
   */
  async setHold(
    reportId: string,
    moderatorId: string,
    until: Date,
    reason: ReportHoldReason,
    shown: ShownHold,
    now: Date = new Date(),
  ): Promise<ReportWithEvidence> {
    const latest = new Date(now);
    latest.setUTCFullYear(latest.getUTCFullYear() + MAX_HOLD_YEARS);
    if (until <= now || until > latest) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE(
          "until",
          until.toISOString(),
          `in the future, at most ${MAX_HOLD_YEARS} years away`,
        ),
      );
    }
    const { set, ownCase } = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockReport(tx, reportId);
      const ownCase = await assertNotAboutModerator(tx, moderatorId, current);
      const holdUntil = current.authorityReportedAt
        ? laterOf(until, authorityPreservedUntil(current.authorityReportedAt))
        : until;
      const after = { holdUntil, holdReason: reason };
      const isSet = isAlready({ holdUntil: current.holdUntil, holdReason: current.holdReason }, after);
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown,
        current: holdStateOf(current),
        asked: { action: "REPORT_HOLD_SET", isSo: isSet },
        whoChanged: whoChangedHold(tx, reportId),
      });
      if (isRepeat || isSet) return { set: null, ownCase };

      await tx.report.update({ where: { id: reportId }, data: after });
      await recordAdminAction(tx, {
        action: "REPORT_HOLD_SET",
        actorId: moderatorId,
        reportId,
        eventId: current.eventId,
        ownCase,
        details: after,
      });
      return { set: after, ownCase };
    });
    if (set) {
      this.logger.info(
        { event: "report.hold.set", reportId, moderatorId, ...set, ownCase, audit: true },
        "Report held",
      );
    }
    return this.getReport(reportId);
  }

  /**
   * Ends a hold. A report sent to the authorities stays held until a year
   * after the submission, which no release shortens. An actioned
   * intimate-image report loses its evidence copy at once, as it would have
   * at the verdict without the hold (docs/moderation.md §7). That can't be
   * undone, so the release holds only for what the page showed (assertAsShown).
   */
  async releaseHold(
    reportId: string,
    moderatorId: string,
    shown: ShownHold,
    now: Date = new Date(),
  ): Promise<ReportWithEvidence> {
    const { kept, released, ownCase } = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockReport(tx, reportId);
      const ownCase = await assertNotAboutModerator(tx, moderatorId, current);
      const { authorityReportedAt } = current;
      const preservedUntil = authorityReportedAt ? authorityPreservedUntil(authorityReportedAt) : null;
      const keptUntil = preservedUntil && preservedUntil > now ? preservedUntil : null;
      const after = { holdUntil: keptUntil, holdReason: keptUntil && current.holdReason };
      const isReleased = isAlready({ holdUntil: current.holdUntil, holdReason: current.holdReason }, after);
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown,
        current: holdStateOf(current),
        asked: { action: "REPORT_HOLD_RELEASED", isSo: isReleased },
        whoChanged: whoChangedHold(tx, reportId),
      });
      if (isRepeat || isReleased) return { kept: keptUntil, released: false, ownCase };

      await tx.report.update({ where: { id: reportId }, data: after });
      await recordAdminAction(tx, {
        action: "REPORT_HOLD_RELEASED",
        actorId: moderatorId,
        reportId,
        eventId: current.eventId,
        ownCase,
        details: { holdUntil: keptUntil },
      });
      return { kept: keptUntil, released: true, ownCase };
    });
    if (released) {
      this.logger.info(
        { event: "report.hold.released", reportId, moderatorId, keptUntil: kept, ownCase, audit: true },
        kept ? "Report hold released down to the authorities' preservation date" : "Report hold released",
      );
    }
    // After a repeat too: the first request may have ended before it got here.
    if (!kept) await this.evidenceService.discardImages([reportId], now);

    return this.getReport(reportId);
  }

  /**
   * Records that the report went to NCMEC's CyberTipline or the police, and
   * when (`authorityReportedAt`). The hold becomes the later of the current
   * one and a year from the submission: the preservation the law asks for
   * (18 U.S.C. §2258A(h); docs/moderation.md §7). A longer hold stays.
   * The number it replaces is kept nowhere, so it is replaced only when the
   * page showed it (assertAsShown).
   */
  async recordAuthorityReport(
    reportId: string,
    moderatorId: string,
    reference: string,
    shown: AuthorityState,
    submitted?: Date,
  ): Promise<ReportWithEvidence> {
    const submittedAt = submitted ?? new Date();
    if (submittedAt.getTime() > Date.now() + SUBMITTED_AT_CLOCK_SKEW_MS) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE("submittedAt", submittedAt.toISOString(), "in the past"),
      );
    }
    const { report, recorded, ownCase } = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockReport(tx, reportId);
      const ownCase = await assertNotAboutModerator(tx, moderatorId, current);
      const { authorityReference, authorityReportedAt, holdUntil, holdReason } = current;
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown,
        current: { authorityReference, authorityReportedAt },
        asked: {
          action: "REPORT_AUTHORITY_REPORTED",
          // Without a date the request means "now", which the first one already filled in.
          isSo:
            authorityReference === reference && (!submitted || authorityReportedAt?.getTime() === submitted.getTime()),
        },
        whoChanged: () => findLastAction(tx, { reportId }, ["REPORT_AUTHORITY_REPORTED"]),
      });
      const after = {
        authorityReference: reference,
        authorityReportedAt: submittedAt,
        holdUntil: laterOf(holdUntil, authorityPreservedUntil(submittedAt)),
        holdReason:
          current.reason === ReportReason.CHILD_SAFETY
            ? ReportHoldReason.CHILD_SAFETY
            : ReportHoldReason.LAW_ENFORCEMENT,
      };
      if (isRepeat || isAlready({ authorityReference, authorityReportedAt, holdUntil, holdReason }, after)) {
        return { report: current, recorded: false, ownCase };
      }

      const report = await tx.report.update({ where: { id: reportId }, data: after, include: { evidence: true } });
      await recordAdminAction(tx, {
        action: "REPORT_AUTHORITY_REPORTED",
        actorId: moderatorId,
        reportId,
        eventId: report.eventId,
        ownCase,
        details: {
          authorityReportedAt: submittedAt,
          holdUntil: report.holdUntil,
          referenceReplaced: authorityReference !== null && authorityReference !== reference,
        },
      });
      return { report, recorded: true, ownCase };
    });
    if (!recorded) return report;
    // The reference itself is neither logged nor recorded: it identifies a case outside Everglow.
    this.logger.info(
      {
        event: "report.authority_report.recorded",
        reportId,
        moderatorId,
        authorityReportedAt: submittedAt,
        holdUntil: report.holdUntil,
        holdReason: report.holdReason,
        ownCase,
        audit: true,
      },
      "Report recorded as reported to the authorities",
    );
    return report;
  }

  /**
   * The report, with its row locked until the transaction ends: another hold,
   * a report to the authorities and the retention purge all wait, so none of
   * them can undo a hold decided from what is read here.
   */
  private async lockReport(tx: Prisma.TransactionClient, reportId: string): Promise<ReportWithEvidence> {
    await tx.$queryRaw`SELECT 1 FROM "Report" WHERE "id" = ${reportId}::uuid FOR UPDATE`;
    const report = await tx.report.findUnique({ where: { id: reportId }, include: { evidence: true } });
    if (!report) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Report", "ID", reportId));
    return report;
  }

  /** Whether removing the reported cover leaves another one that nobody looked at (eventHasAnotherCover). */
  eventHasAnotherCover(report: ReportWithEvidence, moderatorId: string): Promise<boolean | null> {
    return eventHasAnotherCover(this.prisma, report, moderatorId);
  }

  /**
   * Ends an event's review: joins and uploads work again, and the close job may
   * remove its photos. Only the review the page showed, and never with more
   * photos lost than it said (assertAsShown, assertNoMoreLost). Not for a
   * moderator's own case (assertNotOwnCase).
   */
  async liftReview(eventId: string, moderatorId: string, shown: ShownReview): Promise<void> {
    const lifted = await this.prisma.$transaction(async (tx) => {
      await lockEventReports(tx, eventId);
      const event = await lockEvent(tx, eventId);
      if (!event) throw new NotFoundException(RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "ID", eventId));
      const ownCase = await assertNotOwnEvent(tx, moderatorId, eventId);
      const { underReviewAt } = event;
      const isRepeat = await assertAsShown(tx, {
        moderatorId,
        ownCase,
        shown: { underReviewAt: shown.underReviewAt },
        current: { underReviewAt },
        asked: { action: "EVENT_REVIEW_LIFTED", isSo: !underReviewAt },
        whoChanged: () => whoEndedReview(tx, eventId, shown.underReviewAt, underReviewAt),
      });
      if (isRepeat || !underReviewAt) return null;
      assertNoMoreLost(shown.loss, await eventLossAfter(tx, eventId, "END_REVIEW"));

      await tx.event.update({ where: { id: eventId }, data: { underReviewAt: null } });
      await recordAdminAction(tx, { action: "EVENT_REVIEW_LIFTED", actorId: moderatorId, eventId, ownCase });
      return { underReviewAt, ownCase };
    });
    if (!lifted) return;
    this.logger.info(
      { event: "event.review.lifted", eventId, moderatorId, ...lifted, audit: true },
      "Event review lifted",
    );
  }
}
