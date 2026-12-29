import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ReportActorRole, ReportClosedReason, ReportQueue, ReportReason, ReportStatus } from "generated/prisma/client";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { reportingDay } from "src/common/utils/reporting-day";
import { STALE_REPORT_AFTER_HOURS } from "src/moderation/moderation.constants";
import { findReportIdsAbout } from "src/moderation/own-case";
import { NOT_REPLACED, withReplacementOutcome } from "src/moderation/replaced-reports";
import { daysBefore, REMOVAL_DEADLINE_HOURS } from "src/moderation/report-deadlines";
import { PrismaService } from "src/prisma/prisma.service";
import { DailyNumbers } from "./daily-numbers";
import type { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import type {
  DecidedReportsDto,
  IntimateImageReportsDto,
  OpenReportsDto,
  PlatformReportsDto,
  ReportOutcomesDto,
  SafetyMetricsResponseDto,
} from "./dto/safety-metrics-response.dto";
import { addDays, resolveMetricsRange, startOfReportingDay, type MetricsRange } from "./metrics-range";
import { madeDuring, reportingDayOf } from "./metrics-sql";

/** Rows of the time-to-close chart, by the hours they start at. The goal starts the last one. */
const HOURS_FROM = [0, 1, 4, 12, STALE_REPORT_AFTER_HOURS];

const MINUTE_MS = 60_000;

/** The statuses that are a verdict. TARGET_GONE isn't one (docs/moderation.md §3). */
const VERDICTS = [ReportStatus.ACTIONED, ReportStatus.DISMISSED];

const OUTCOME: Record<ReportStatus, keyof ReportOutcomesDto> = {
  [ReportStatus.OPEN]: "open",
  [ReportStatus.ACTIONED]: "removed",
  [ReportStatus.DISMISSED]: "dismissed",
  [ReportStatus.TARGET_GONE]: "targetGone",
};

type FiledReports = { day: string; reason: ReportReason; status: ReportStatus; aboutCaller: boolean; reports: number };

/** What was reported, what became of it, and how long that took. */
@Injectable()
export class SafetyMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async safety(
    moderatorId: string,
    query: MetricsRangeQueryDto,
    now: Date = new Date(),
  ): Promise<SafetyMetricsResponseDto> {
    const range = resolveMetricsRange(query, now);
    const keptFrom = this.reportsKeptFrom(now);
    if (range.from < keptFrom) {
      throw new BadRequestException(
        RESPONSE_TEMPLATES.INVALID_VALUE(
          "from",
          range.from,
          `${keptFrom} or later: closed reports from before are gone`,
        ),
      );
    }

    const ownReportIds = await findReportIdsAbout(this.prisma, moderatorId);
    const [numbers, open, platform, intimateImages, filed] = await Promise.all([
      DailyNumbers.read(this.prisma, range),
      this.open(ownReportIds),
      this.platform(range, range.previousFrom >= keptFrom, ownReportIds),
      this.intimateImages(range, now),
      this.filed(range, ownReportIds),
    ]);
    const [aboutCaller, others] = [true, false].map((about) =>
      filed.filter((reports) => reports.aboutCaller === about),
    );
    return {
      range: numbers.rangeDto(),
      totals: {
        filed: numbers.total("reportsFiled"),
        closed: numbers.total("reportsClosed"),
        photosAdded: numbers.total("photosAdded"),
      },
      open,
      platform,
      intimateImages,
      byReason: Object.values(ReportReason).map((reason) => {
        const ofReason = others.filter((reports) => reports.reason === reason);
        return { reason, filed: count(ofReason), ...addUp(ofReason) };
      }),
      aboutCaller: count(aboutCaller),
      days: numbers.days.map(({ day, status, row }) => ({
        day,
        status,
        filed: row?.reportsFiled ?? null,
        photosAdded: row?.photosAdded ?? null,
        outcomes: addUp(filed.filter((reports) => reports.day === day)),
      })),
    };
  }

  /**
   * The first day whose reports are all still there. The evidence job deletes a
   * closed one REPORT_RETENTION_DAYS after it closed, so a day further back
   * would look calmer than it was.
   */
  private reportsKeptFrom(now: Date): string {
    const retentionDays = this.config.getOrThrow<number>("moderation.reportRetentionDays");
    return addDays(reportingDay(daysBefore(now, retentionDays)), 1);
  }

  /**
   * Here and in `platform`, the reports about the caller are left out: which
   * queue theirs is in, and since when, tells them what it is about
   * (docs/moderation.md §8), and they can take away all the others.
   */
  private async open(ownReportIds: string[]): Promise<OpenReportsDto> {
    const rows = await this.prisma.report.groupBy({
      by: ["queue"],
      where: { status: ReportStatus.OPEN, id: { notIn: ownReportIds } },
      _count: { _all: true },
      _min: { escalatedAt: true },
    });
    const of = (queue: ReportQueue) => rows.find((row) => row.queue === queue);
    return {
      organizers: of(ReportQueue.ORGANIZERS)?._count._all ?? 0,
      platform: of(ReportQueue.PLATFORM)?._count._all ?? 0,
      oldestPlatformSince: of(ReportQueue.PLATFORM)?._min.escalatedAt ?? null,
    };
  }

  /**
   * The report written for each identical copy of a removed image is not in
   * it: it reaches the moderators and closes in the same instant, so one
   * decision would count as many, all made in no time.
   */
  private async platform(
    range: MetricsRange,
    previousIsKept: boolean,
    ownReportIds: string[],
  ): Promise<PlatformReportsDto> {
    const closed = await this.prisma.report.findMany({
      where: {
        id: { notIn: ownReportIds },
        status: { in: VERDICTS },
        closedByRole: ReportActorRole.PLATFORM,
        escalatedAt: { not: null },
        resolvedAt: during(previousIsKept ? range.previousFrom : range.from, range.to),
      },
      select: { escalatedAt: true, resolvedAt: true },
    });
    const reports = closed.filter(({ escalatedAt, resolvedAt }) => escalatedAt!.getTime() !== resolvedAt!.getTime());
    const from = startOfReportingDay(range.from);
    const minutesOf = (isInRange: boolean) =>
      reports
        .filter(({ resolvedAt }) => resolvedAt! >= from === isInRange)
        .map(({ escalatedAt, resolvedAt }) => Math.max(0, resolvedAt!.getTime() - escalatedAt!.getTime()) / MINUTE_MS);
    const minutes = minutesOf(true);
    return {
      goalHours: STALE_REPORT_AFTER_HOURS,
      ...decided(minutes),
      byHours: HOURS_FROM.map((fromHours, index) => {
        const toHours = HOURS_FROM[index + 1] ?? null;
        const inside = (took: number) =>
          (index === 0 || took > fromHours * 60) && (toHours === null || took <= toHours * 60);
        return { fromHours, toHours, reports: minutes.filter(inside).length };
      }),
      previous: previousIsKept ? decided(minutesOf(false)) : null,
    };
  }

  /**
   * `removalDueAt` is the deadline each report got when it was filed, so nothing here works it out again.
   *
   * TARGET_GONE counts as closed late, though it is no verdict: only the
   * evidence job closes such a report that way, a year after nobody did.
   *
   * Reports about the caller are in it: a deadline that is missed must show
   * to everyone.
   */
  private async intimateImages(range: MetricsRange, now: Date): Promise<IntimateImageReportsDto> {
    const [reports, open, overdue] = await Promise.all([
      this.prisma.report.findMany({
        where: { removalDueAt: { not: null }, resolvedAt: during(range.from, range.to), ...NOT_REPLACED },
        select: { removalDueAt: true, resolvedAt: true },
      }),
      this.prisma.report.count({ where: { status: ReportStatus.OPEN, removalDueAt: { not: null } } }),
      this.prisma.report.count({ where: { status: ReportStatus.OPEN, removalDueAt: { lte: now } } }),
    ]);
    return {
      limitHours: REMOVAL_DEADLINE_HOURS,
      closed: reports.length,
      inTime: reports.filter(({ removalDueAt, resolvedAt }) => resolvedAt! <= removalDueAt!).length,
      open,
      overdue,
    };
  }

  /**
   * The reports filed in the range, those about the caller apart: a moderator
   * must not learn the reason of one (docs/moderation.md §8), and could take
   * the reports they may read away from the ones of a single day. When it was
   * filed and what became of it they can see in GET /admin/reports, and what
   * that shows is counted here. Anyone else's replaced report isn't an outcome
   * of its own.
   */
  private async filed(range: MetricsRange, ownReportIds: string[]): Promise<FiledReports[]> {
    const from = startOfReportingDay(range.from);
    const until = startOfReportingDay(addDays(range.to, 1));
    const rows = await this.prisma.$queryRaw<FiledReports[]>`
      SELECT ${reportingDayOf(`r."createdAt"`)}::text AS "day", r."reason"::text AS "reason",
        r."status"::text AS "status", r."id" = ANY(${ownReportIds}::uuid[]) AS "aboutCaller", count(*)::int AS "reports"
      FROM "Report" r
      WHERE ${madeDuring(`r."createdAt"`, from, until)} AND r."closedReason" IS DISTINCT FROM 'REPLACED'
      GROUP BY 1, 2, 3, 4`;
    const own = await this.prisma.report.findMany({
      where: {
        id: { in: ownReportIds },
        closedReason: ReportClosedReason.REPLACED,
        createdAt: { gte: from, lt: until },
      },
    });
    const shown = (await withReplacementOutcome(this.prisma, own)).map(({ createdAt, reason, status }) => ({
      day: reportingDay(createdAt),
      reason,
      status,
      aboutCaller: true,
      reports: 1,
    }));
    return [...rows, ...shown];
  }
}

const during = (from: string, to: string) => ({
  gte: startOfReportingDay(from),
  lt: startOfReportingDay(addDays(to, 1)),
});

const count = (filed: FiledReports[]): number => filed.reduce((sum, { reports }) => sum + reports, 0);

const addUp = (filed: FiledReports[]): ReportOutcomesDto => {
  const outcomes: ReportOutcomesDto = { open: 0, removed: 0, dismissed: 0, targetGone: 0 };
  for (const { status, reports } of filed) outcomes[OUTCOME[status]] += reports;
  return outcomes;
};

const decided = (minutes: number[]): DecidedReportsDto => {
  const sorted = [...minutes].sort((a, b) => a - b);
  const median = sorted[Math.ceil(sorted.length / 2) - 1];
  return {
    decided: minutes.length,
    withinGoal: minutes.filter((took) => took <= STALE_REPORT_AFTER_HOURS * 60).length,
    medianMinutes: median === undefined ? null : Math.round(median),
  };
};
