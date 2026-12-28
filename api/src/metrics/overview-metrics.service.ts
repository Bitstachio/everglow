import { Injectable } from "@nestjs/common";
import type { DailyTotals } from "generated/prisma/client";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { PrismaService } from "src/prisma/prisma.service";
import { DailyNumbers } from "./daily-numbers";
import type { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import type { OverviewMetricsResponseDto, StandingDto } from "./dto/overview-metrics-response.dto";
import { resolveMetricsRange } from "./metrics-range";

/** The headline numbers, all from the nightly totals: nothing here counts photos or events itself. */
@Injectable()
export class OverviewMetricsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(query: MetricsRangeQueryDto, now: Date = new Date()): Promise<OverviewMetricsResponseDto> {
    const numbers = await DailyNumbers.read(this.prisma, resolveMetricsRange(query, now));
    return {
      range: numbers.rangeDto(),
      standing: toStanding(numbers.lastMeasured()),
      standingBefore: toStanding(numbers.measuredBefore()),
      totals: {
        newAccounts: numbers.total("newAccounts"),
        newEvents: numbers.total("newEvents"),
        joins: numbers.total("joins"),
        photosAdded: numbers.total("photosAdded"),
      },
      days: numbers.days.map(({ day, status, row }) => ({
        day,
        status,
        newAccounts: row?.newAccounts ?? null,
        newEvents: row?.newEvents ?? null,
        joins: row?.joins ?? null,
        photosAdded: row?.photosAdded ?? null,
      })),
    };
  }
}

/** The nine columns are written together, so a measured row has them all. */
const toStanding = (row: DailyTotals | null): StandingDto | null =>
  row && {
    day: calendarDateOf(row.day),
    accounts: row.accounts!,
    suspendedAccounts: row.suspendedAccounts!,
    upcomingEvents: row.upcomingEvents!,
    openEvents: row.openEvents!,
    closedEvents: row.closedEvents!,
    suspendedEvents: row.suspendedEvents!,
    photos: row.photos!,
    photoBytes: row.photoBytes!.toString(),
    openReports: row.openReports!,
  };
