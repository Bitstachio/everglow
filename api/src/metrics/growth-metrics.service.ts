import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { DailyNumbers } from "./daily-numbers";
import type { FirstStepsDto, GrowthMetricsResponseDto } from "./dto/growth-metrics-response.dto";
import type { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import { addDays, resolveMetricsRange, startOfReportingDay, type MetricsRange } from "./metrics-range";
import { madeDuring, reportingDayOf } from "./metrics-sql";

type FirstStepsOfDay = FirstStepsDto & { day: string };

const NONE: FirstStepsDto = { accounts: 0, onboarded: 0, inAnEvent: 0, invited: 0, created: 0, neither: 0 };

@Injectable()
export class GrowthMetricsService {
  constructor(private readonly prisma: PrismaService) {}

  async growth(query: MetricsRangeQueryDto, now: Date = new Date()): Promise<GrowthMetricsResponseDto> {
    const range = resolveMetricsRange(query, now);
    const [numbers, steps] = await Promise.all([DailyNumbers.read(this.prisma, range), this.firstStepsByDay(range)]);
    const byDay = new Map(steps.map((day) => [day.day, day]));
    return {
      range: numbers.rangeDto(),
      totals: {
        newAccounts: numbers.total("newAccounts"),
        newEvents: numbers.total("newEvents"),
        joins: numbers.total("joins"),
      },
      firstSteps: addUp(steps.filter(({ day }) => day >= range.from)),
      previousFirstSteps: addUp(steps.filter(({ day }) => day < range.from)),
      days: range.days.map((day) => {
        const { invited, created, neither } = byDay.get(day) ?? NONE;
        return { day, invited, created, neither };
      }),
    };
  }

  /**
   * How far the accounts made on each day have come, the days compared with
   * included. Read from the accounts, since nothing stores it: the one query
   * here that isn't over a table of numbers. It reads `User` once, and one
   * index entry or a few for each account of the range. An account being
   * deleted is out of sight, as everywhere.
   *
   * The creator's own place in an event is an `EventAccess` row like a
   * guest's, so the first row says which came first. A creator who is gone is
   * null, and never the person asked about.
   */
  private firstStepsByDay(range: MetricsRange): Promise<FirstStepsOfDay[]> {
    const from = startOfReportingDay(range.previousFrom);
    const until = startOfReportingDay(addDays(range.to, 1));
    return this.prisma.$queryRaw<FirstStepsOfDay[]>`
      SELECT made."day"::text AS "day",
        count(*)::int AS "accounts",
        count(*) FILTER (WHERE made."onboarded")::int AS "onboarded",
        count(*) FILTER (WHERE made."onboarded" AND first."own" IS NOT NULL)::int AS "inAnEvent",
        count(*) FILTER (WHERE NOT first."own")::int AS "invited",
        count(*) FILTER (WHERE first."own")::int AS "created",
        count(*) FILTER (WHERE first."own" IS NULL)::int AS "neither"
      FROM (
        SELECT u."id", ${reportingDayOf(`u."createdAt"`)} AS "day",
          EXISTS (SELECT 1 FROM "UserDetails" d WHERE d."userId" = u."id") AS "onboarded"
        FROM "User" u
        WHERE ${madeDuring(`u."createdAt"`, from, until)} AND u."deletionStartedAt" IS NULL
      ) made
      LEFT JOIN LATERAL (
        SELECT e."creatorId" IS NOT DISTINCT FROM made."id" AS "own"
        FROM "EventAccess" a JOIN "Event" e ON e."id" = a."eventId"
        WHERE a."userId" = made."id"
        ORDER BY a."createdAt", a."id"
        LIMIT 1
      ) first ON true
      GROUP BY made."day"`;
  }
}

const addUp = (days: FirstStepsOfDay[]): FirstStepsDto =>
  days.reduce(
    (sum, day) => ({
      accounts: sum.accounts + day.accounts,
      onboarded: sum.onboarded + day.onboarded,
      inAnEvent: sum.inAnEvent + day.inAnEvent,
      invited: sum.invited + day.invited,
      created: sum.created + day.created,
      neither: sum.neither + day.neither,
    }),
    NONE,
  );
