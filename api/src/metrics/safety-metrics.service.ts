import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ReportActorRole, ReportQueue, ReportReason, ReportStatus } from "generated/prisma/client";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { reportingDay } from "src/common/utils/reporting-day";
import { STALE_REPORT_AFTER_HOURS } from "src/moderation/moderation.constants";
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

type FiledReports = { day: string; reason: ReportReason; status: ReportStatus; reports: number };

/** What was reported, what became of it, and how long that took. */
@Injectable()
export class SafetyMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async safety(query: MetricsRangeQueryDto, now: Date = new Date()): Promise<SafetyMetricsResponseDto> {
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

    const [numbers, open, platform, intimateImages, filed] = await Promise.all([
      DailyNumbers.read(this.prisma, range),
      this.open(),
      this.platform(range, range.previousFrom >= keptFrom),
      this.intimateImages(range),
      this.filed(range),
    ]);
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
        const ofReason = filed.filter((reports) => reports.reason === reason);
        return { reason, filed: ofReason.reduce((sum, { reports }) => sum + reports, 0), ...addUp(ofReason) };
      }),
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

  private async open(): Promise<OpenReportsDto> {
    const rows = await this.prisma.report.groupBy({
      by: ["queue"],
      where: { status: ReportStatus.OPEN },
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

  private async platform(range: MetricsRange, previousIsKept: boolean): Promise<PlatformReportsDto> {
    const reports = await this.prisma.report.findMany({
      where: {
        status: { in: VERDICTS },
        closedByRole: ReportActorRole.PLATFORM,
        escalatedAt: { not: null },
        resolvedAt: during(previousIsKept ? range.previousFrom : range.from, range.to),
      },
      select: { escalatedAt: true, resolvedAt: true },
    });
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

  /** `removalDueAt` is the deadline each report got when it was filed, so nothing here works it out again. */
  private async intimateImages(range: MetricsRange): Promise<IntimateImageReportsDto> {
    const reports = await this.prisma.report.findMany({
      where: { status: { in: VERDICTS }, removalDueAt: { not: null }, resolvedAt: during(range.from, range.to) },
      select: { removalDueAt: true, resolvedAt: true },
    });
    return {
      limitHours: REMOVAL_DEADLINE_HOURS,
      decided: reports.length,
      inTime: reports.filter(({ removalDueAt, resolvedAt }) => resolvedAt! <= removalDueAt!).length,
    };
  }

  private filed(range: MetricsRange): Promise<FiledReports[]> {
    const from = startOfReportingDay(range.from);
    const until = startOfReportingDay(addDays(range.to, 1));
    return this.prisma.$queryRaw<FiledReports[]>`
      SELECT ${reportingDayOf(`r."createdAt"`)}::text AS "day", r."reason"::text AS "reason",
        r."status"::text AS "status", count(*)::int AS "reports"
      FROM "Report" r
      WHERE ${madeDuring(`r."createdAt"`, from, until)}
      GROUP BY 1, 2, 3`;
  }
}

const during = (from: string, to: string) => ({
  gte: startOfReportingDay(from),
  lt: startOfReportingDay(addDays(to, 1)),
});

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
