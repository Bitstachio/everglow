import type { DailyTotals, PrismaClient } from "generated/prisma/client";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";
import { calendarDateOf } from "src/plans/gallery-schedule";
import {
  METRICS_DAY_STATUSES,
  type MetricsDayStatus,
  type MetricsRangeDto,
  type PeriodTotalDto,
} from "./dto/metrics-common.dto";
import { dateColumn, type MetricsRange } from "./metrics-range";

/** The columns that say what happened on a day. They are never null in a row. */
export type HappenedColumn =
  | "newAccounts"
  | "newEvents"
  | "joins"
  | "photosAdded"
  | "galleriesOpened"
  | "galleriesClosed"
  | "reportsFiled"
  | "reportsClosed";

/** One day of the range. `row` is null when the day wasn't counted. */
export interface CountedDay {
  day: string;
  status: MetricsDayStatus;
  row: DailyTotals | null;
}

/** The first day that was counted, or null while there is none. */
export const collectionStart = async (db: Pick<PrismaClient, "dailyTotals">): Promise<string | null> => {
  const first = await db.dailyTotals.findFirst({ orderBy: { day: "asc" }, select: { day: true } });
  return first ? calendarDateOf(first.day) : null;
};

/**
 * The nightly totals of a range and of the days before it that it is compared
 * with (docs/usage-numbers.md). It keeps apart what a chart must not mix up: a
 * day nobody counted, and a day on which nothing happened.
 */
export class DailyNumbers {
  /** Every day of the range, oldest first. */
  readonly days: CountedDay[];
  private readonly previousRows: DailyTotals[];

  constructor(
    private readonly range: MetricsRange,
    /** The first day that was counted, or null while there is none. */
    readonly collectedFrom: string | null,
    rows: DailyTotals[],
  ) {
    const byDay = new Map(rows.map((row) => [calendarDateOf(row.day), row]));
    this.days = range.days.map((day) => {
      const row = byDay.get(day) ?? null;
      return { day, status: statusOf(day, row, collectedFrom), row };
    });
    this.previousRows = rows.filter((row) => calendarDateOf(row.day) < range.from);
  }

  static async read(db: Pick<PrismaClient, "dailyTotals">, range: MetricsRange): Promise<DailyNumbers> {
    const [collectedFrom, rows] = await Promise.all([
      collectionStart(db),
      db.dailyTotals.findMany({
        where: { day: { gte: dateColumn(range.previousFrom), lte: dateColumn(range.to) } },
        orderBy: { day: "asc" },
      }),
    ]);
    return new DailyNumbers(range, collectedFrom, rows);
  }

  rangeDto(): MetricsRangeDto {
    return rangeDto(this.range, this.collectedFrom, this.countedRows().length);
  }

  total(column: HappenedColumn): PeriodTotalDto {
    const rows = this.countedRows();
    const sum = (counted: DailyTotals[]) => counted.reduce((total, row) => total + row[column], 0);
    const { length } = this.range.days;
    const comparable = rows.length === length && this.previousRows.length === length;
    return { value: rows.length === 0 ? null : sum(rows), previous: comparable ? sum(this.previousRows) : null };
  }

  /** The latest day of the range at whose end things were measured. */
  lastMeasured(): DailyTotals | null {
    return this.countedRows().findLast(wasMeasured) ?? null;
  }

  /** The day before the range, if things were measured at its end. */
  measuredBefore(): DailyTotals | null {
    const row = this.previousRows.at(-1);
    return row && calendarDateOf(row.day) === this.range.previousTo && wasMeasured(row) ? row : null;
  }

  private countedRows(): DailyTotals[] {
    return this.days.flatMap(({ row }) => (row ? [row] : []));
  }
}

export const rangeDto = (range: MetricsRange, collectedFrom: string | null, daysCounted: number): MetricsRangeDto => ({
  from: range.from,
  to: range.to,
  days: range.days.length,
  previousFrom: range.previousFrom,
  previousTo: range.previousTo,
  timeZone: REPORTING_TIME_ZONE,
  collectedFrom,
  daysCounted,
});

/** A row filled in later has none of the numbers that say how things stood. */
const wasMeasured = (row: DailyTotals): boolean => row.accounts !== null;

const statusOf = (day: string, row: DailyTotals | null, collectedFrom: string | null): MetricsDayStatus => {
  if (row) return wasMeasured(row) ? METRICS_DAY_STATUSES.COUNTED : METRICS_DAY_STATUSES.COUNTED_LATE;
  return collectedFrom !== null && day > collectedFrom
    ? METRICS_DAY_STATUSES.MISSING
    : METRICS_DAY_STATUSES.BEFORE_COLLECTION;
};
