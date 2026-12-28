import { ApiProperty } from "@nestjs/swagger";
import { ReportReason } from "generated/prisma/client";
import { MetricsDayDto, MetricsRangeDto, PeriodTotalDto } from "./metrics-common.dto";

export class SafetyTotalsDto {
  @ApiProperty({ type: PeriodTotalDto })
  filed: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "Reports that closed, for any reason." })
  closed: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "To see reports against how much was shared." })
  photosAdded: PeriodTotalDto;
}

/** Reports open right now, whatever the range, without those about the caller. */
export class OpenReportsDto {
  @ApiProperty({ type: "integer", description: "With the organizers of their event." })
  organizers: number;

  @ApiProperty({ type: "integer", description: "With the platform's moderators." })
  platform: number;

  @ApiProperty({
    type: String,
    format: "date-time",
    nullable: true,
    description: "When the one that has been with the moderators the longest reached them. Null when they have none.",
  })
  oldestPlatformSince: Date | null;
}

export class ReportsByHoursDto {
  @ApiProperty({ type: "integer", description: "Took longer than this." })
  fromHours: number;

  @ApiProperty({ type: "integer", nullable: true, description: "Took no longer than this. Null for no upper end." })
  toHours: number | null;

  @ApiProperty({ type: "integer" })
  reports: number;
}

/** Reports a moderator decided, by when they did. From when a report reached the moderators to the verdict. */
export class DecidedReportsDto {
  @ApiProperty({ type: "integer" })
  decided: number;

  @ApiProperty({ type: "integer", description: "Those decided within `goalHours`." })
  withinGoal: number;

  @ApiProperty({ type: "integer", nullable: true, description: "Half took no longer. Null when none was decided." })
  medianMinutes: number | null;
}

/** Without the reports about the caller (docs/moderation.md §8). */
export class PlatformReportsDto extends DecidedReportsDto {
  @ApiProperty({ type: "integer", description: "After how many hours a report with the moderators is overdue." })
  goalHours: number;

  @ApiProperty({ type: [ReportsByHoursDto] })
  byHours: ReportsByHoursDto[];

  @ApiProperty({
    type: DecidedReportsDto,
    nullable: true,
    description: "The same over the days right before. Null when reports from then may have been deleted.",
  })
  previous: DecidedReportsDto | null;
}

/** Reports of an intimate image, which the law gives a deadline (docs/moderation.md §7). */
export class IntimateImageReportsDto {
  @ApiProperty({ type: "integer", description: "The legal limit, from when the report was filed." })
  limitHours: number;

  @ApiProperty({
    type: "integer",
    description:
      "Those that closed in the range. One that closed because its target was gone counts too: that takes a year, so " +
      "nobody acted in time.",
  })
  closed: number;

  @ApiProperty({ type: "integer", description: "Those of them that closed within the limit. The others were late." })
  inTime: number;

  @ApiProperty({ type: "integer", description: "Open right now, whatever the range. `overdue` ones included." })
  open: number;

  @ApiProperty({
    type: "integer",
    description: "Open right now and past the limit, whatever the range: a deadline is being missed.",
  })
  overdue: number;
}

/** What became of reports, as they stand now. */
export class ReportOutcomesDto {
  @ApiProperty({ type: "integer" })
  open: number;

  @ApiProperty({ type: "integer", description: "Judged, and something was removed or suspended." })
  removed: number;

  @ApiProperty({ type: "integer", description: "Judged, and left as it was." })
  dismissed: number;

  @ApiProperty({ type: "integer", description: "Closed because what it was about was deleted. Not a verdict." })
  targetGone: number;
}

export class ReportsByReasonDto extends ReportOutcomesDto {
  @ApiProperty({ enum: ReportReason, enumName: "ReportReason" })
  reason: ReportReason;

  @ApiProperty({ type: "integer", description: "The four below together." })
  filed: number;
}

/** The reports filed on one day. Only `filed` and `photosAdded` depend on the status. */
export class SafetyDayDto extends MetricsDayDto {
  @ApiProperty({ type: "integer", nullable: true })
  filed: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  photosAdded: number | null;

  @ApiProperty({ type: ReportOutcomesDto, description: "Read from the reports themselves, so never unknown." })
  outcomes: ReportOutcomesDto;
}

/** Whether moderation keeps up. */
export class SafetyMetricsResponseDto {
  @ApiProperty({ type: MetricsRangeDto })
  range: MetricsRangeDto;

  @ApiProperty({ type: SafetyTotalsDto })
  totals: SafetyTotalsDto;

  @ApiProperty({ type: OpenReportsDto })
  open: OpenReportsDto;

  @ApiProperty({ type: PlatformReportsDto })
  platform: PlatformReportsDto;

  @ApiProperty({ type: IntimateImageReportsDto })
  intimateImages: IntimateImageReportsDto;

  @ApiProperty({
    type: [ReportsByReasonDto],
    description: "Reports filed in the range, without the ones in `aboutCaller`. Every reason is there.",
  })
  byReason: ReportsByReasonDto[];

  @ApiProperty({
    type: "integer",
    description:
      "Reports filed in the range that are about the caller, as in GET /admin/reports. `byReason` leaves them out, " +
      "since it would give their reason away. Everything else counts them.",
  })
  aboutCaller: number;

  @ApiProperty({ type: [SafetyDayDto], description: "Every day of the range, oldest first." })
  days: SafetyDayDto[];
}
