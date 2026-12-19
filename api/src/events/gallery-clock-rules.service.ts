import { Injectable } from "@nestjs/common";
import { Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { scheduleByCurrentRules } from "src/plans/gallery-schedule";
import { PrismaService } from "src/prisma/prisma.service";

/** What one pass did. */
export interface GalleryClockRulesResult {
  /** Galleries upcoming or open that were compared with the current rules. */
  checked: number;
  /** Galleries whose opening or closing moved. */
  moved: number;
}

const PAGE_SIZE = 500;

const scheduleSelect = {
  id: true,
  date: true,
  timezone: true,
  galleryWindowDays: true,
  galleryOpensAt: true,
  galleryClosesAt: true,
} satisfies Prisma.EventSelect;

type ScheduledEvent = Prisma.EventGetPayload<{ select: typeof scheduleSelect }>;

/**
 * Keeps galleries opening and closing at midnight when a place changes its
 * clock rules. An event stores a calendar day and a time zone; the moments
 * computed from them are stored too, for the jobs and lists to query, and go
 * an hour wrong when the rules change after that. New rules arrive with the
 * Node version, so with a deploy (docs/event-quotas.md).
 */
@Injectable()
export class GalleryClockRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async applyCurrentRules(now: Date = new Date()): Promise<GalleryClockRulesResult> {
    const result: GalleryClockRulesResult = { checked: 0, moved: 0 };
    let lastId: string | undefined;

    for (;;) {
      const events = await this.prisma.event.findMany({
        where: {
          galleryClosedAt: null,
          deactivatedAt: null,
          // UTC has no rules to change. Events from before time zones were kept have it as a stand-in.
          timezone: { not: "UTC" },
          OR: [{ galleryOpensAt: { gt: now } }, { galleryClosesAt: { gt: now } }],
          ...(lastId && { id: { gt: lastId } }),
        },
        orderBy: { id: "asc" },
        take: PAGE_SIZE,
        select: scheduleSelect,
      });

      for (const event of events) {
        result.checked += 1;
        if (await this.moveIfNeeded(event, now)) result.moved += 1;
      }
      if (events.length < PAGE_SIZE) return result;
      lastId = events[events.length - 1].id;
    }
  }

  private async moveIfNeeded(event: ScheduledEvent, now: Date): Promise<boolean> {
    const schedule = scheduleByCurrentRules(event, now);
    if (!schedule) return false;

    // Only while the row is as it was read: an organizer may be moving or closing the event right now.
    const { count } = await this.prisma.event.updateMany({
      where: { ...event, galleryClosedAt: null, deactivatedAt: null },
      data: schedule,
    });
    if (count === 0) return false;

    this.logger.info(
      {
        event: "event.gallery_clock_rules.moved",
        eventId: event.id,
        timezone: event.timezone,
        from: { opensAt: event.galleryOpensAt, closesAt: event.galleryClosesAt },
        to: { opensAt: schedule.galleryOpensAt, closesAt: schedule.galleryClosesAt },
      },
      "Moved a gallery's schedule to the current time zone rules",
    );
    return true;
  }
}
