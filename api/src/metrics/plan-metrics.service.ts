import { Injectable } from "@nestjs/common";
import { type DailyTotals, EventPlan, PlanLimit } from "generated/prisma/client";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { EventPlanService } from "src/plans/event-plan.service";
import { ACCOUNT_PLAN_LIMITS, ACCOUNT_PLANS } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { DailyNumbers, rangeDto } from "./daily-numbers";
import type { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import type {
  ClosedGalleriesDto,
  GalleryLengthDto,
  PlanMetricsResponseDto,
  RefusedEventsDto,
  StoredDto,
} from "./dto/plan-metrics-response.dto";
import { addDays, dateColumn, resolveMetricsRange, startOfReportingDay, type MetricsRange } from "./metrics-range";
import { madeDuring, reportingDayOf } from "./metrics-sql";
import { RecordedDays } from "./recorded-days";

/** Rows of the storage chart, by the percent of its limit a gallery uses. The last one has no upper end. */
const SHARES_FROM = [0, 25, 50, 75, 90];

/** Rows of the storage table, by their fewest members, 0 when everybody left. The last one has no upper end. */
const SIZES_FROM = [0, 11, 21];

interface ClosedGallery {
  day: string;
  bytes: bigint;
  storageLimitBytes: bigint | null;
  members: number;
}

/** Where the plan's limits refuse people, and how full galleries get. */
@Injectable()
export class PlanMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventPlans: EventPlanService,
  ) {}

  async plans(query: MetricsRangeQueryDto, now: Date = new Date()): Promise<PlanMetricsResponseDto> {
    const range = resolveMetricsRange(query, now);
    const [numbers, plan, refusals, closed] = await Promise.all([
      DailyNumbers.read(this.prisma, range),
      this.eventPlans.currentPlan(EventPlan.FREE),
      this.refusalsByDay(range),
      this.closedGalleries(range),
    ]);
    const recorded = new RecordedDays(range, numbers.collectedFrom);
    const known = recorded.known();
    const options = this.eventPlans.galleryWindowOptions(plan);
    const [refusedEvents, galleryLengths] = await Promise.all([
      this.refusedEvents(known),
      this.galleryLengths(range, options),
    ]);

    const refused = (limit: PlanLimit) => (day: string) => refusals.get(`${day} ${limit}`) ?? 0;
    const freedOn = new Map<string, number>();
    for (const { day, bytes } of closed) freedOn.set(day, (freedOn.get(day) ?? 0) + Number(bytes));
    const freed = recorded.total((day) => freedOn.get(day) ?? 0);

    return {
      range: rangeDto(range, recorded.collectedFrom, known.length),
      plan: {
        maxActiveEvents: ACCOUNT_PLAN_LIMITS[ACCOUNT_PLANS.FREE].maxActiveEvents,
        memberLimit: plan.memberLimit,
        storageLimitBytes: plan.storageLimitBytes?.toString() ?? null,
        galleryDayOptions: options,
      },
      refusals: {
        activeEvents: recorded.total(refused(PlanLimit.ACTIVE_EVENTS)),
        eventMembers: recorded.total(refused(PlanLimit.EVENT_MEMBERS)),
        eventStorage: recorded.total(refused(PlanLimit.EVENT_STORAGE)),
      },
      refusedEvents,
      storage: toStored(numbers.lastMeasured()),
      storageBefore: toStored(numbers.measuredBefore()),
      freedBytes: { value: freed.value?.toString() ?? null, previous: freed.previous?.toString() ?? null },
      closedGalleries: describeGalleries(closed.filter(({ day }) => known.includes(day))),
      galleryLengths,
      days: numbers.days.map(({ day, row }) => {
        const isKnown = recorded.isKnown(day);
        return {
          day,
          status: recorded.statusOf(day),
          activeEvents: isKnown ? refused(PlanLimit.ACTIVE_EVENTS)(day) : null,
          eventMembers: isKnown ? refused(PlanLimit.EVENT_MEMBERS)(day) : null,
          eventStorage: isKnown ? refused(PlanLimit.EVENT_STORAGE)(day) : null,
          freedBytes: isKnown ? (freedOn.get(day) ?? 0).toString() : null,
          photoBytes: row?.photoBytes?.toString() ?? null,
        };
      }),
    };
  }

  /** Refusals by `day limit`, the days compared with included. */
  private async refusalsByDay(range: MetricsRange): Promise<Map<string, number>> {
    const rows = await this.prisma.limitRefusalDay.groupBy({
      by: ["day", "limit"],
      where: { day: { gte: dateColumn(range.previousFrom), lte: dateColumn(range.to) } },
      _sum: { count: true },
    });
    return new Map(rows.map(({ day, limit, _sum }) => [`${calendarDateOf(day)} ${limit}`, _sum.count ?? 0]));
  }

  private async refusedEvents(known: string[]): Promise<RefusedEventsDto> {
    if (known.length === 0) return { eventMembers: 0, eventStorage: 0 };
    const rows = await this.prisma.$queryRaw<{ limit: PlanLimit; events: number }[]>`
      SELECT r."limit"::text AS "limit", count(DISTINCT r."eventId")::int AS "events"
      FROM "LimitRefusalDay" r
      WHERE r."day" BETWEEN ${known[0]}::date AND ${known.at(-1)}::date AND r."eventId" IS NOT NULL
      GROUP BY 1`;
    const of = (limit: PlanLimit) => rows.find((row) => row.limit === limit)?.events ?? 0;
    return { eventMembers: of(PlanLimit.EVENT_MEMBERS), eventStorage: of(PlanLimit.EVENT_STORAGE) };
  }

  /** What each held when it closed, the days compared with included. One that never opened held nothing. */
  private closedGalleries(range: MetricsRange): Promise<ClosedGallery[]> {
    const from = startOfReportingDay(range.previousFrom);
    const until = startOfReportingDay(addDays(range.to, 1));
    return this.prisma.$queryRaw<ClosedGallery[]>`
      SELECT ${reportingDayOf(`s."closedAt"`)}::text AS "day", s."bytes", s."storageLimitBytes", s."members"
      FROM "GallerySummary" s
      WHERE ${madeDuring(`s."closedAt"`, from, until)} AND s."openedAt" IS NOT NULL`;
  }

  /**
   * Which lengths the events made in the range got. No index is on when an
   * event was made, but one is on when its gallery closed: an event can't have
   * closed before it was made, so only those not closed before the range are
   * looked at.
   */
  private async galleryLengths(range: MetricsRange, options: number[]): Promise<GalleryLengthDto[]> {
    const from = startOfReportingDay(range.from);
    const rows = await this.prisma.event.groupBy({
      by: ["galleryWindowDays"],
      where: {
        createdAt: { gte: from, lt: startOfReportingDay(addDays(range.to, 1)) },
        OR: [{ galleryClosedAt: null }, { galleryClosedAt: { gte: from } }],
      },
      _count: { _all: true },
    });
    const events = new Map<number | null, number>(options.map((days) => [days, 0]));
    for (const { galleryWindowDays, _count } of rows) events.set(galleryWindowDays, _count._all);
    return [...events]
      .map(([days, count]) => ({ days, events: count }))
      .sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity));
  }
}

const toStored = (row: DailyTotals | null): StoredDto | null =>
  row && { day: calendarDateOf(row.day), photoBytes: row.photoBytes!.toString(), openEvents: row.openEvents! };

const averageOf = (galleries: ClosedGallery[]): string | null =>
  galleries.length === 0
    ? null
    : (galleries.reduce((total, { bytes }) => total + bytes, 0n) / BigInt(galleries.length)).toString();

const describeGalleries = (galleries: ClosedGallery[]): ClosedGalleriesDto => {
  const sorted = galleries.map(({ bytes }) => bytes).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const limited = galleries.flatMap(({ bytes, storageLimitBytes }) =>
    storageLimitBytes === null ? [] : [storageLimitBytes === 0n ? 100 : Number((bytes * 100n) / storageLimitBytes)],
  );
  return {
    galleries: galleries.length,
    averageBytes: averageOf(galleries),
    medianBytes: sorted[Math.ceil(sorted.length / 2) - 1]?.toString() ?? null,
    byShareOfLimit: SHARES_FROM.map((fromPercent, index) => {
      const toPercent = SHARES_FROM[index + 1] ?? null;
      const inside = (percent: number) => percent >= fromPercent && (toPercent === null || percent < toPercent);
      return { fromPercent, toPercent, galleries: limited.filter(inside).length };
    }),
    withoutLimit: galleries.length - limited.length,
    bySize: SIZES_FROM.map((from, index) => {
      const to = index + 1 < SIZES_FROM.length ? SIZES_FROM[index + 1] - 1 : null;
      const inside = galleries.filter(({ members }) => members >= from && (to === null || members <= to));
      return { from, to, galleries: inside.length, averageBytes: averageOf(inside) };
    }),
  };
};
