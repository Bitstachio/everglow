import { METRICS_DAY_STATUSES, type MetricsDayStatus, type PeriodTotalDto } from "./dto/metrics-common.dto";
import type { MetricsRange } from "./metrics-range";

/**
 * Which days of a range are known for what is written the moment it happens:
 * gallery summaries and refused limits. They have no row for a day on which
 * nothing happened, so the first night of the daily totals says from when a day
 * without rows means zero. The tables are recorded since the same release.
 */
export class RecordedDays {
  constructor(
    private readonly range: MetricsRange,
    /** The first day with daily totals, or null while there is none. */
    readonly collectedFrom: string | null,
  ) {}

  /** On the day recording began, only what came after that moment is there. */
  statusOf(day: string): MetricsDayStatus {
    if (this.collectedFrom === null || day < this.collectedFrom) return METRICS_DAY_STATUSES.BEFORE_COLLECTION;
    return day === this.collectedFrom ? METRICS_DAY_STATUSES.PARTIAL : METRICS_DAY_STATUSES.COUNTED;
  }

  isKnown(day: string): boolean {
    return this.statusOf(day) !== METRICS_DAY_STATUSES.BEFORE_COLLECTION;
  }

  /** The known days of the range, oldest first. */
  known(): string[] {
    return this.range.days.filter((day) => this.isKnown(day));
  }

  /** Whether the range can be compared with the days before it: recording began before both. */
  get comparable(): boolean {
    return this.collectedFrom !== null && this.collectedFrom < this.range.previousFrom;
  }

  /** `valueOf` of each day added up: over the known days of the range, and over the days before it when comparable. */
  total(valueOf: (day: string) => number): PeriodTotalDto {
    const sum = (days: string[]) => days.reduce((total, day) => total + valueOf(day), 0);
    const known = this.known();
    return {
      value: known.length === 0 ? null : sum(known),
      previous: this.comparable ? sum(this.range.previousDays) : null,
    };
  }
}
