import { Injectable } from "@nestjs/common";
import { Event, NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { trackBackgroundWork } from "src/common/shutdown/background-work";
import { GalleryClosingWindow } from "src/notifications/notification-catalogue";
import { NotificationsService } from "src/notifications/notifications.service";
import {
  daysUntilLastGalleryDay,
  endOfLocalDay,
  membersToNotify,
  noticeMemberSelect,
} from "src/plans/gallery-notice-hours";
import { PrismaService } from "src/prisma/prisma.service";

/** What one reminder pass queued. Counts are pushes, not events. */
export interface GalleryClosingReminderResult {
  /** `GALLERY_CLOSING` pushes queued for "closes today" and "closes tomorrow". */
  reminded1d: number;
  /** `GALLERY_CLOSING` pushes queued for the 7-day window (14+ day galleries only). */
  reminded7d: number;
  /** Galleries considered for "closes today" and "closes tomorrow". */
  events1d: number;
  /** Galleries considered for the 7-day window. */
  events7d: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_HOURS = 24;

/** Galleries shorter than this get no 7-day reminder. */
const MIN_WINDOW_DAYS_FOR_7D = 14;

type ClosingGallery = Pick<Event, "id" | "timezone" | "galleryWindowDays" | "deactivatedById"> & {
  galleryClosesAt: Date;
};

/**
 * Queues the closing reminders from docs/event-quotas.md and EV-72: every
 * member of a roll that has confirmed photos gets one push at 09:00 where they
 * are, on the day before its last day ("closes tomorrow"), and another seven
 * days before its last day when the host picked a 14-day or longer window. A gallery closes at the end of its last day, so days are
 * counted on the event's calendar, not in hours.
 *
 * Later passes that day reach people who joined since, and galleries that had
 * no photos at 09:00. Whoever was still missed, and everyone in a one-day
 * gallery, hears on the last day itself that it "closes today". The two share
 * a dedupe key, so nobody gets both, and reruns are safe. Only people with a
 * phone to send to are counted, and one whose reminder never went out gets it
 * again, so someone who allows notifications late, or an outage at 09:00,
 * costs nobody the warning. An event an organizer ended closes the day after,
 * so its members are reminded the same way, at once by `kick`; not the
 * organizer who did it. A gallery whose notify throws is logged and the pass
 * carries on with the rest.
 */
@Injectable()
export class GalleryClosingReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * After an organizer ended an event: tell the others now rather than at the
   * next pass. Never throws and never waits; a stopping API does wait for it.
   */
  kick(eventId: string): void {
    trackBackgroundWork(this.remindClosingGalleries(new Date(), eventId)).catch((error: unknown) =>
      this.logFailure(error, eventId),
    );
  }

  /** One pass over every gallery that closes soon, or over one event's. */
  async remindClosingGalleries(now: Date = new Date(), eventId?: string): Promise<GalleryClosingReminderResult> {
    // Hours bound the query; the days on the event's own calendar decide. During
    // the day before its last day a gallery has 24 to 48 hours left, and seven
    // days before it 7 to 8 days, an hour either way when clocks change.
    const closingSoon = (await this.findClosing(now, 0, 2 * DAY_HOURS + 1, eventId)).filter(
      (event) => daysUntilLastGalleryDay(event, now) <= 1,
    );
    const closingIn7d = (await this.findClosing(now, 7 * DAY_HOURS - 1, 8 * DAY_HOURS + 1, eventId)).filter(
      (event) =>
        event.galleryWindowDays !== null &&
        event.galleryWindowDays >= MIN_WINDOW_DAYS_FOR_7D &&
        daysUntilLastGalleryDay(event, now) === 7,
    );

    let reminded1d = 0;
    let reminded7d = 0;

    for (const event of closingSoon) {
      const window = daysUntilLastGalleryDay(event, now) === 1 ? "1d" : "today";
      reminded1d += await this.notifyMembersOrLog(event, window, now);
    }
    for (const event of closingIn7d) {
      reminded7d += await this.notifyMembersOrLog(event, "7d", now);
    }

    if (reminded1d + reminded7d > 0) this.notifications.kick();

    return {
      reminded1d,
      reminded7d,
      events1d: closingSoon.length,
      events7d: closingIn7d.length,
    };
  }

  /**
   * Open galleries with confirmed photos that close after `fromHours` and at
   * most `toHours` from now. Under review too: that doesn't stop the clock, and
   * members can still save the photos until then.
   */
  private async findClosing(
    now: Date,
    fromHours: number,
    toHours: number,
    eventId?: string,
  ): Promise<ClosingGallery[]> {
    const from = new Date(now.getTime() + fromHours * HOUR_MS);
    const until = new Date(now.getTime() + toHours * HOUR_MS);
    const events = await this.prisma.event.findMany({
      where: {
        ...(eventId && { id: eventId }),
        galleryClosedAt: null,
        suspendedAt: null,
        galleryClosesAt: { gt: from, lte: until },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, timezone: true, galleryWindowDays: true, galleryClosesAt: true, deactivatedById: true },
    });
    return events.filter((event): event is ClosingGallery => event.galleryClosesAt !== null);
  }

  /** One gallery's reminder. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyMembersOrLog(gallery: ClosingGallery, window: GalleryClosingWindow, now: Date): Promise<number> {
    try {
      return await this.notifyMembers(gallery, window, now);
    } catch (error) {
      this.logFailure(error, gallery.id, window);
      return 0;
    }
  }

  private logFailure(error: unknown, eventId: string, window?: GalleryClosingWindow): void {
    this.logger.error(
      { err: error as Error, event: "event.gallery_closing_reminder.failed", eventId, window },
      "Closing reminder failed for a gallery; the next run retries it",
    );
  }

  private async notifyMembers(gallery: ClosingGallery, window: GalleryClosingWindow, now: Date): Promise<number> {
    const { id: eventId, timezone, galleryClosesAt, deactivatedById } = gallery;
    const members = await this.prisma.eventAccess.findMany({
      // Whoever has no phone yet is found by a later pass, once they do.
      where: {
        eventId,
        user: { devices: { some: {} } },
        // Whoever ended the event knows.
        ...(deactivatedById && { userId: { not: deactivatedById } }),
      },
      select: noticeMemberSelect,
    });
    const userIds = membersToNotify(members, gallery, now, now);
    if (userIds.length === 0) return 0;

    // "Tomorrow" is no longer true once the day ends, and nothing is once the gallery has closed.
    const until = new Date(Math.min(endOfLocalDay(timezone, now).getTime(), galleryClosesAt.getTime()));
    return this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.notifications.notify(
        tx,
        NotificationType.GALLERY_CLOSING,
        userIds,
        { eventId, window, until: until.toISOString() },
        { againIfNeverSent: true },
      ),
    );
  }
}
