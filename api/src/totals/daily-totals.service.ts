import { Injectable } from "@nestjs/common";
import { PhotoStatus, Prisma, ReportStatus } from "generated/prisma/client";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";
import { eventsInGalleryState } from "src/plans/event-plan.service";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { GALLERY_STATES } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { lockDailyTotals } from "./daily-totals-lock";
import { lastFullDays } from "./reporting-day";

/**
 * How far back a run looks for nights that were missed, last night included.
 * The older a day, the more of what happened on it has been deleted since, so
 * an older one stays without a row rather than get numbers that are far too low.
 */
export const DAILY_TOTALS_MAX_DAYS = 14;

/** What one run did. */
export interface DailyTotalsResult {
  /** Rows written: 1 on a normal night, 0 when they were all there already. */
  daysWritten: number;
  /** Earlier nights without a row, filled in with what happened on them only. */
  missedDays: number;
}

/** How things stand at one moment, named as the columns of DailyTotals. */
type Standing = Required<
  Pick<
    Prisma.DailyTotalsUncheckedCreateInput,
    | "accounts"
    | "suspendedAccounts"
    | "upcomingEvents"
    | "openEvents"
    | "closedEvents"
    | "suspendedEvents"
    | "photos"
    | "photoBytes"
    | "openReports"
  >
>;

/** Room for a missed fortnight to be counted at once, where Prisma gives a transaction 5 seconds. */
const TRANSACTION_TIMEOUT_MS = 60_000;

const dateOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/**
 * Writes one row of totals per day for the admin dashboard
 * (docs/usage-numbers.md): what happened that day, and how things stood when
 * the job ran, soon after midnight. It only counts, and deletes nothing.
 *
 * A day that has a row is never counted again, so running twice changes
 * nothing. Only a gallery that opens again is taken off the day it had closed
 * on (gallery-give-back.ts). Nights that were missed get a row with what happened on them; how
 * things stood then can't be known any more, and stays null.
 */
@Injectable()
export class DailyTotalsService {
  constructor(private readonly prisma: PrismaService) {}

  async writeMissingDays(now: Date = new Date()): Promise<DailyTotalsResult> {
    const days = await this.daysWithoutRow(now);
    if (days.length === 0) return { daysWritten: 0, missedDays: 0 };

    const [lastNight] = lastFullDays(now, 1);
    const standing = days.includes(lastNight) ? await this.howThingsStand(now) : null;
    const daysWritten = await this.prisma.$transaction(
      async (tx) => {
        await lockDailyTotals(tx);
        const written = await this.countWhatHappened(tx, days);
        // Only a row without them: another run may have written the day first.
        if (standing) {
          await tx.dailyTotals.updateMany({ where: { day: dateOf(lastNight), accounts: null }, data: standing });
        }
        return written;
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
    return { daysWritten, missedDays: days.filter((day) => day !== lastNight).length };
  }

  /** Last night, and the nights since the first row that were missed. The first run ever writes last night only. */
  private async daysWithoutRow(now: Date): Promise<string[]> {
    const days = lastFullDays(now, DAILY_TOTALS_MAX_DAYS);
    const [first, written] = await Promise.all([
      this.prisma.dailyTotals.findFirst({ orderBy: { day: "asc" }, select: { day: true } }),
      this.prisma.dailyTotals.findMany({ where: { day: { in: days.map(dateOf) } }, select: { day: true } }),
    ]);
    if (!first) return days.slice(0, 1);

    const firstDay = calendarDateOf(first.day);
    const done = new Set(written.map(({ day }) => calendarDateOf(day)));
    return days.filter((day) => day > firstDay && !done.has(day));
  }

  /**
   * One row per day, in one statement. A day runs from its midnight to the next
   * one in the reporting zone, which Postgres turns into UTC, the columns' time,
   * so a day with a clock change is counted over its 23 or 25 hours.
   *
   * What a gallery that has ended held comes from its summary, which outlives
   * its photos and its event. The rows themselves answer for every other one.
   * A replaced report isn't an outcome of its own, so it isn't counted as closed.
   */
  private countWhatHappened(tx: Prisma.TransactionClient, days: string[]): Promise<number> {
    const during = (column: string) =>
      Prisma.sql`${Prisma.raw(column)} >= bounds."from" AND ${Prisma.raw(column)} < bounds."until"`;
    // A gallery whose event was deactivated while upcoming never opened, and so never closed either.
    const liveGalleries = (column: string) => Prisma.sql`(
      SELECT count(*) FROM "Event" e
      WHERE ${during(column)}
        AND (e."galleryClosesAt" IS NULL OR e."galleryOpensAt" <= e."galleryClosesAt")
        AND NOT EXISTS (SELECT 1 FROM "GallerySummary" s WHERE s."eventId" = e."id")
    )`;

    return tx.$executeRaw`
      INSERT INTO "DailyTotals" (
        "day", "newAccounts", "newEvents", "joins", "photosAdded",
        "galleriesOpened", "galleriesClosed", "reportsFiled", "reportsClosed"
      )
      SELECT d."day",
        (SELECT count(*) FROM "User" u WHERE ${during(`u."createdAt"`)}),
        (SELECT count(*) FROM "Event" e WHERE ${during(`e."createdAt"`)}),
        (SELECT count(*) FROM "EventAccess" a JOIN "Event" e ON e."id" = a."eventId"
          WHERE ${during(`a."createdAt"`)} AND a."userId" IS DISTINCT FROM e."creatorId"),
        (SELECT count(*) FROM "Photo" p
          WHERE p."status" = ${PhotoStatus.READY}::"PhotoStatus" AND ${during(`p."createdAt"`)}
            AND NOT EXISTS (SELECT 1 FROM "GallerySummary" s WHERE s."eventId" = p."eventId"))
          + (SELECT COALESCE(sum(g."photos"), 0) FROM "GalleryPhotoDay" g WHERE g."day" = d."day"),
        ${liveGalleries(`e."galleryOpensAt"`)}
          + (SELECT count(*) FROM "GallerySummary" s WHERE ${during(`s."openedAt"`)}),
        ${liveGalleries(`e."galleryClosesAt"`)}
          + (SELECT count(*) FROM "GallerySummary" s WHERE ${during(`s."closedAt"`)} AND s."openedAt" IS NOT NULL),
        (SELECT count(*) FROM "Report" r WHERE ${during(`r."createdAt"`)}),
        (SELECT count(*) FROM "Report" r
          WHERE ${during(`r."resolvedAt"`)} AND r."closedReason" IS DISTINCT FROM 'REPLACED')
      FROM unnest(${days}::text[]::date[]) AS d("day")
      CROSS JOIN LATERAL (
        SELECT d."day"::timestamp AT TIME ZONE ${REPORTING_TIME_ZONE}::text AT TIME ZONE 'UTC' AS "from",
          (d."day" + 1)::timestamp AT TIME ZONE ${REPORTING_TIME_ZONE}::text AT TIME ZONE 'UTC' AS "until"
      ) bounds
      ON CONFLICT ("day") DO NOTHING`;
  }

  /** Everything at one moment: the queries share a snapshot. An account being deleted is out of sight here as everywhere. */
  private async howThingsStand(now: Date): Promise<Standing> {
    const account = { deletionStartedAt: null };
    const [accounts, suspendedAccounts, upcomingEvents, openEvents, closedEvents, suspendedEvents, held, openReports] =
      await this.prisma.$transaction(
        [
          this.prisma.user.count({ where: account }),
          this.prisma.user.count({ where: { ...account, suspendedAt: { not: null } } }),
          this.prisma.event.count({ where: eventsInGalleryState(GALLERY_STATES.UPCOMING, now) }),
          this.prisma.event.count({ where: eventsInGalleryState(GALLERY_STATES.OPEN, now) }),
          this.prisma.event.count({ where: eventsInGalleryState(GALLERY_STATES.CLOSED, now) }),
          this.prisma.event.count({ where: { suspendedAt: { not: null } } }),
          this.prisma.photo.aggregate({
            where: { status: PhotoStatus.READY },
            _count: { _all: true },
            _sum: { sizeBytes: true },
          }),
          this.prisma.report.count({ where: { status: ReportStatus.OPEN } }),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    return {
      accounts,
      suspendedAccounts,
      upcomingEvents,
      openEvents,
      closedEvents,
      suspendedEvents,
      photos: held._count._all,
      photoBytes: BigInt(held._sum.sizeBytes ?? 0),
      openReports,
    };
  }
}
