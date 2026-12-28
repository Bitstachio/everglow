import { ApiProperty } from "@nestjs/swagger";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";

/** What is known about one day (docs/usage-numbers.md). */
export const METRICS_DAY_STATUSES = {
  /** Counted the night after it. */
  COUNTED: "COUNTED",
  /** Filled in by a later run: how things stood at its end was never measured. */
  COUNTED_LATE: "COUNTED_LATE",
  /** The day recording began: what came earlier that day is missing. */
  PARTIAL: "PARTIAL",
  /** No row, though counting had begun. */
  MISSING: "MISSING",
  /** Before the first day that was counted. */
  BEFORE_COLLECTION: "BEFORE_COLLECTION",
} as const;

export type MetricsDayStatus = (typeof METRICS_DAY_STATUSES)[keyof typeof METRICS_DAY_STATUSES];

/** The days an answer is about, and how many of them are known. */
export class MetricsRangeDto {
  @ApiProperty({ type: String, format: "date", example: "2026-11-21" })
  from: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-20", description: "Included." })
  to: string;

  @ApiProperty({ type: "integer", example: 30 })
  days: number;

  @ApiProperty({ type: String, format: "date", description: "First of as many days right before the range." })
  previousFrom: string;

  @ApiProperty({ type: String, format: "date", description: "Last of them, included." })
  previousTo: string;

  @ApiProperty({ example: REPORTING_TIME_ZONE, description: "The time zone a day is a calendar day in." })
  timeZone: string;

  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "The first day that was ever counted. Null when none was yet.",
  })
  collectedFrom: string | null;

  @ApiProperty({
    type: "integer",
    description: "How many of the days have a count. When lower than `days`, a total covers only those.",
  })
  daysCounted: number;
}

/** A number added up over the range. */
export class PeriodTotalDto {
  @ApiProperty({ type: "integer", nullable: true, description: "Null when no day of the range was counted." })
  value: number | null;

  @ApiProperty({
    type: "integer",
    nullable: true,
    description: "The same over the days right before. Null unless every day of both periods was counted.",
  })
  previous: number | null;
}

/** One day, and what is known about it. */
export class MetricsDayDto {
  @ApiProperty({ type: String, format: "date", example: "2026-12-20" })
  day: string;

  @ApiProperty({
    enum: METRICS_DAY_STATUSES,
    enumName: "MetricsDayStatus",
    description:
      "COUNTED the night after. COUNTED_LATE: a later run filled it in, without how things stood. PARTIAL: " +
      "recording began during it, so its numbers may be low. MISSING: not counted, or not yet. BEFORE_COLLECTION: " +
      "before counting began. The day's numbers are null for the last two.",
  })
  status: MetricsDayStatus;
}
