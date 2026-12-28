import { ApiProperty } from "@nestjs/swagger";
import { MetricsDayDto, MetricsRangeDto, PeriodTotalDto } from "./metrics-common.dto";

/** How things stood at the end of one day, measured soon after midnight. */
export class StandingDto {
  @ApiProperty({ type: String, format: "date", description: "The day at whose end this was measured." })
  day: string;

  @ApiProperty({ type: "integer", description: "Accounts, without those being deleted. Suspended ones are included." })
  accounts: number;

  @ApiProperty({ type: "integer" })
  suspendedAccounts: number;

  @ApiProperty({ type: "integer" })
  upcomingEvents: number;

  @ApiProperty({ type: "integer" })
  openEvents: number;

  @ApiProperty({ type: "integer" })
  closedEvents: number;

  @ApiProperty({ type: "integer", description: "Each is also one of the upcoming, open or closed events." })
  suspendedEvents: number;

  @ApiProperty({ type: "integer" })
  photos: number;

  @ApiProperty({
    type: String,
    example: "286000000000",
    description: "Bytes of the photos' originals, as a decimal string.",
  })
  photoBytes: string;

  @ApiProperty({ type: "integer" })
  openReports: number;
}

/** What happened over the range. */
export class OverviewTotalsDto {
  @ApiProperty({ type: PeriodTotalDto })
  newAccounts: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto })
  newEvents: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "People who joined someone else's event." })
  joins: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto })
  photosAdded: PeriodTotalDto;
}

/** What happened on one day. Every number is null when the day wasn't counted. */
export class OverviewDayDto extends MetricsDayDto {
  @ApiProperty({ type: "integer", nullable: true })
  newAccounts: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  newEvents: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  joins: number | null;

  @ApiProperty({ type: "integer", nullable: true })
  photosAdded: number | null;
}

/** The headline numbers of the whole app. */
export class OverviewMetricsResponseDto {
  @ApiProperty({ type: MetricsRangeDto })
  range: MetricsRangeDto;

  @ApiProperty({
    type: StandingDto,
    nullable: true,
    description: "How things stood at the end of the latest measured day of the range. Null when none was measured.",
  })
  standing: StandingDto | null;

  @ApiProperty({
    type: StandingDto,
    nullable: true,
    description: "The same at the end of the day before the range. Null when that day wasn't measured.",
  })
  standingBefore: StandingDto | null;

  @ApiProperty({ type: OverviewTotalsDto })
  totals: OverviewTotalsDto;

  @ApiProperty({ type: [OverviewDayDto], description: "Every day of the range, oldest first." })
  days: OverviewDayDto[];
}
