import { ApiProperty } from "@nestjs/swagger";
import { MetricsRangeDto, PeriodTotalDto } from "./metrics-common.dto";

/** What happened over the range, as counted each night. */
export class GrowthTotalsDto {
  @ApiProperty({ type: PeriodTotalDto })
  newAccounts: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto })
  newEvents: PeriodTotalDto;

  @ApiProperty({ type: PeriodTotalDto, description: "People who joined someone else's event." })
  joins: PeriodTotalDto;
}

/** How the new accounts' first event came about. */
export class FirstEventsDto {
  @ApiProperty({ type: "integer", description: "The first event they are in is someone else's." })
  invited: number;

  @ApiProperty({ type: "integer", description: "The first event they are in is their own." })
  created: number;

  @ApiProperty({ type: "integer", description: "In no event, or no longer." })
  neither: number;
}

/** How far the accounts made in a period have come by now. Only accounts that still exist. */
export class FirstStepsDto extends FirstEventsDto {
  @ApiProperty({ type: "integer", description: "All of them: `invited`, `created` and `neither` together." })
  accounts: number;

  @ApiProperty({ type: "integer", description: "Those who picked a name and a username." })
  onboarded: number;

  @ApiProperty({ type: "integer", description: "Those who did, and are in an event." })
  inAnEvent: number;
}

/** The accounts made on one day, by how their first event came about. */
export class GrowthDayDto extends FirstEventsDto {
  @ApiProperty({ type: String, format: "date", example: "2026-12-20" })
  day: string;
}

/** Where new accounts come from, and how far they get. */
export class GrowthMetricsResponseDto {
  @ApiProperty({ type: MetricsRangeDto })
  range: MetricsRangeDto;

  @ApiProperty({ type: GrowthTotalsDto })
  totals: GrowthTotalsDto;

  @ApiProperty({
    type: FirstStepsDto,
    description:
      "Counted from the accounts themselves, so it also covers days before `collectedFrom`. A little lower than " +
      "`totals.newAccounts`: accounts deleted since aren't in it.",
  })
  firstSteps: FirstStepsDto;

  @ApiProperty({ type: FirstStepsDto, description: "The same for the accounts made in the days right before." })
  previousFirstSteps: FirstStepsDto;

  @ApiProperty({ type: [GrowthDayDto], description: "Every day of the range, oldest first. Zero means none." })
  days: GrowthDayDto[];
}
