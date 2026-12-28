import { Injectable } from "@nestjs/common";
import { EventPlan, type Prisma } from "generated/prisma/client";
import { DateTime } from "luxon";
import { EventPlanService, eventsInGalleryState } from "src/plans/event-plan.service";
import { GALLERY_STATES } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";
import { collectionStart, rangeDto } from "./daily-numbers";
import type {
  EventMetricsResponseDto,
  EventStepsDto,
  FirstGuestDto,
  OpenGalleriesDto,
  PhotoArrivalDto,
} from "./dto/event-metrics-response.dto";
import type { MetricsRangeQueryDto } from "./dto/metrics-range-query.dto";
import { addDays, resolveMetricsRange, startOfReportingDay } from "./metrics-range";
import { madeDuring, reportingDayOf } from "./metrics-sql";
import { RecordedDays } from "./recorded-days";

/**
 * From how many people a gallery needs photos to count as live, the one number
 * the dashboard is after. With two it may be a couple; three make a shared album.
 */
export const LIVE_CONTRIBUTORS = 3;

/** Rows of the event size chart, by their fewest members. The last one has no upper end. */
const SIZES_FROM = [0, 6, 11, 21];

/** What an event's limits depend on. */
const LIMIT_FIELDS = {
  id: true,
  planId: true,
  bonusStorageBytes: true,
  galleryOpensAt: true,
  galleryClosesAt: true,
  galleryClosedAt: true,
  deactivatedAt: true,
} satisfies Prisma.EventSelect;

type ClosedDay = EventStepsDto & { day: string; live: number; guests: number; photos: number };

const NONE_CLOSED: Omit<ClosedDay, "day"> = {
  closed: 0,
  hadGuest: 0,
  fiveOrMoreMembers: 0,
  fiveOrMoreMembersAndLive: 0,
  live: 0,
  guests: 0,
  photos: 0,
};

/** A closed gallery whose event still exists. */
interface ClosedGallery {
  id: string;
  live: boolean;
  openedAt: Date;
  closedAt: Date;
  firstGuestAt: Date | null;
  timezone: string;
  /** Null for a gallery that was closed early: its last days never came. */
  galleryDays: number | null;
}

/**
 * How events turn out, told by the galleries that closed in the range. Their
 * summaries say how many people added photos; for an open gallery only its
 * photos could, and reading all of those is too much for a page load. An event
 * that just opened has also not had its chance yet.
 */
@Injectable()
export class EventMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventPlans: EventPlanService,
  ) {}

  async events(query: MetricsRangeQueryDto, now: Date = new Date()): Promise<EventMetricsResponseDto> {
    const range = resolveMetricsRange(query, now);
    const recorded = new RecordedDays(range, await collectionStart(this.prisma));
    const known = recorded.known();
    const [closedDays, galleries, openGalleries] = await Promise.all([
      this.closedByDay(range.previousFrom, range.to),
      known.length === 0 ? [] : this.closedGalleries(known[0], range.to),
      this.openGalleries(now),
    ]);
    const closed = new Map(closedDays.map((day) => [day.day, day]));
    const on = (day: string) => closed.get(day) ?? NONE_CLOSED;
    const sum = (column: keyof typeof NONE_CLOSED) => known.reduce((total, day) => total + on(day)[column], 0);

    return {
      range: rangeDto(range, recorded.collectedFrom, known.length),
      liveContributors: LIVE_CONTRIBUTORS,
      totals: {
        closed: recorded.total((day) => on(day).closed),
        live: recorded.total((day) => on(day).live),
        guests: recorded.total((day) => on(day).guests),
        photos: recorded.total((day) => on(day).photos),
      },
      steps: {
        closed: sum("closed"),
        hadGuest: sum("hadGuest"),
        fiveOrMoreMembers: sum("fiveOrMoreMembers"),
        fiveOrMoreMembersAndLive: sum("fiveOrMoreMembersAndLive"),
      },
      firstGuest: firstGuestOf(galleries),
      photoArrival: await this.photoArrival(galleries),
      openGalleries,
      days: range.days.map((day) => ({
        day,
        status: recorded.statusOf(day),
        closed: recorded.isKnown(day) ? on(day).closed : null,
        live: recorded.isKnown(day) ? on(day).live : null,
      })),
    };
  }

  /** One that was deactivated or deleted before its gallery opened never had photos to come, and isn't counted. */
  private closedByDay(from: string, to: string): Promise<ClosedDay[]> {
    return this.prisma.$queryRaw<ClosedDay[]>`
      SELECT ${reportingDayOf(`s."closedAt"`)}::text AS "day",
        count(*)::int AS "closed",
        count(*) FILTER (WHERE s."members" > 1)::int AS "hadGuest",
        count(*) FILTER (WHERE s."members" >= 5)::int AS "fiveOrMoreMembers",
        count(*) FILTER (WHERE s."members" >= 5 AND s."contributors" >= ${LIVE_CONTRIBUTORS})::int
          AS "fiveOrMoreMembersAndLive",
        count(*) FILTER (WHERE s."contributors" >= ${LIVE_CONTRIBUTORS})::int AS "live",
        sum(s."members" - s."organizers")::int AS "guests",
        sum(s."photos")::int AS "photos"
      FROM "GallerySummary" s
      WHERE ${madeDuring(`s."closedAt"`, startOfReportingDay(from), startOfReportingDay(addDays(to, 1)))}
        AND s."openedAt" IS NOT NULL
      GROUP BY 1`;
  }

  /** The members are still there after a gallery closes. Whoever left before that is not. */
  private closedGalleries(from: string, to: string): Promise<ClosedGallery[]> {
    return this.prisma.$queryRaw<ClosedGallery[]>`
      SELECT s."id", s."contributors" >= ${LIVE_CONTRIBUTORS} AS "live", s."openedAt", s."closedAt", guest."firstGuestAt",
        e."timezone", CASE WHEN NOT s."deactivated" THEN e."galleryWindowDays" END AS "galleryDays"
      FROM "GallerySummary" s
      JOIN "Event" e ON e."id" = s."eventId"
      CROSS JOIN LATERAL (
        SELECT min(a."createdAt") AS "firstGuestAt" FROM "EventAccess" a
        WHERE a."eventId" = e."id" AND a."userId" IS DISTINCT FROM e."creatorId"
      ) guest
      WHERE ${madeDuring(`s."closedAt"`, startOfReportingDay(from), startOfReportingDay(addDays(to, 1)))}
        AND s."openedAt" IS NOT NULL`;
  }

  /**
   * On which of its days each photo came. A gallery's days are those of its
   * event's time zone, and photos are kept by reporting day, so a photo from
   * late in a western evening counts toward the next day, or toward the last.
   *
   * One that was open for other days than it was given is left out: closed
   * early, or given days back after a suspension (giveBackSuspendedDays). Its
   * extra days would all count as its last.
   */
  private async photoArrival(galleries: ClosedGallery[]): Promise<PhotoArrivalDto[]> {
    const whole = galleries.flatMap((gallery) =>
      gallery.galleryDays !== null && closedOn(gallery) === addDays(openedOn(gallery), gallery.galleryDays - 1)
        ? [{ ...gallery, galleryDays: gallery.galleryDays }]
        : [],
    );
    if (whole.length === 0) return [];

    const rows = await this.prisma.$queryRaw<{ galleryDays: number; index: number; photos: number }[]>`
      SELECT g."days" AS "galleryDays",
        GREATEST(0, LEAST(p."day" - g."openedOn", g."days" - 1)) AS "index",
        sum(p."photos")::int AS "photos"
      FROM unnest(
        ${whole.map(({ id }) => id)}::uuid[], ${whole.map(openedOn)}::text[]::date[],
        ${whole.map(({ galleryDays }) => galleryDays)}::int[]
      ) AS g("id", "openedOn", "days")
      JOIN "GalleryPhotoDay" p ON p."galleryId" = g."id"
      GROUP BY 1, 2`;

    const lengths = [...new Set(whole.map(({ galleryDays }) => galleryDays))].sort((a, b) => a - b);
    return lengths.map((galleryDays) => {
      const byDay = Array.from({ length: galleryDays }, () => 0);
      for (const row of rows) if (row.galleryDays === galleryDays) byDay[row.index] = row.photos;
      return {
        galleryDays,
        galleries: whole.filter((gallery) => gallery.galleryDays === galleryDays).length,
        photos: byDay.reduce((total, photos) => total + photos, 0),
        byDay,
      };
    });
  }

  /** Reads the events that are open and their members, by index, and no photos. */
  private async openGalleries(now: Date): Promise<OpenGalleriesDto> {
    const open = eventsInGalleryState(GALLERY_STATES.OPEN, now);
    const [plan, events, members] = await Promise.all([
      this.eventPlans.currentPlan(EventPlan.FREE),
      this.prisma.event.findMany({ where: open, select: LIMIT_FIELDS }),
      this.prisma.eventAccess.groupBy({ by: ["eventId"], where: { event: open }, _count: { _all: true } }),
    ]);
    const limits = await this.eventPlans.limitsForEvents(events);
    const bySize = SIZES_FROM.map((from, index) => ({
      from,
      to: index + 1 < SIZES_FROM.length ? SIZES_FROM[index + 1] - 1 : null,
      galleries: 0,
    }));
    let full = 0;
    const membersOf = new Map(members.map(({ eventId, _count }) => [eventId, _count._all]));
    // One that everybody left stays open until its reports are closed.
    for (const { id } of events) {
      const count = membersOf.get(id) ?? 0;
      const limit = limits.get(id)?.memberLimit ?? null;
      if (limit !== null && count >= limit) full += 1;
      else bySize.findLast(({ from }) => from <= count)!.galleries += 1;
    }
    return { memberLimit: plan.memberLimit, bySize, full };
  }
}

const localDay = (at: Date, timezone: string): string =>
  DateTime.fromJSDate(at, { zone: timezone }).toFormat("yyyy-MM-dd");

const openedOn = ({ openedAt, timezone }: ClosedGallery): string => localDay(openedAt, timezone);

/** Its last day: a gallery closes at the end of one (gallerySchedule). */
const closedOn = ({ closedAt, timezone }: ClosedGallery): string => localDay(closedAt, timezone);

const firstGuestOf = (galleries: ClosedGallery[]): FirstGuestDto => {
  const firstGuest = {
    dayBeforeOrEarlier: { galleries: 0, live: 0 },
    onTheDay: { galleries: 0, live: 0 },
    afterOrNever: { galleries: 0, live: 0 },
  };
  for (const gallery of galleries) {
    const opened = openedOn(gallery);
    const joined = gallery.firstGuestAt && localDay(gallery.firstGuestAt, gallery.timezone);
    const when =
      joined === null || joined > opened ? "afterOrNever" : joined === opened ? "onTheDay" : "dayBeforeOrEarlier";
    firstGuest[when].galleries += 1;
    if (gallery.live) firstGuest[when].live += 1;
  }
  return firstGuest;
};
