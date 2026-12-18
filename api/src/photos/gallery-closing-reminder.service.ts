import { Injectable } from "@nestjs/common";
import { NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { NotificationsService } from "src/notifications/notifications.service";
import { PrismaService } from "src/prisma/prisma.service";

/** What one reminder pass queued. Counts are new outbox rows, not events. */
export interface GalleryClosingReminderResult {
  /** New `GALLERY_CLOSING` rows for the 1-day window. */
  reminded1d: number;
  /** New `GALLERY_CLOSING` rows for the 7-day window (14+ day galleries only). */
  reminded7d: number;
  /** Galleries considered for the 1-day window. */
  events1d: number;
  /** Galleries considered for the 7-day window. */
  events7d: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Queues the closing reminders from docs/event-quotas.md and EV-72: every
 * member of a roll that has confirmed photos gets one push a day before
 * `galleryClosesAt`, and another seven days before when the host picked a
 * 14-day or longer window. The seven-day push goes out in the day before the
 * seven days are up (6 to 7 days left), so it never overlaps the one-day
 * push. Dedupe keys make hourly reruns and date moves safe; a deactivated
 * gallery closes at once and is skipped. A gallery whose notify throws is
 * logged and the pass carries on with the rest.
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

  async remindClosingGalleries(now: Date = new Date()): Promise<GalleryClosingReminderResult> {
    const events1d = await this.findClosing(now, 0, 1);
    const events7d = (await this.findClosing(now, 6, 7)).filter(
      (event) => event.galleryWindowDays != null && event.galleryWindowDays >= 14,
    );

    let reminded1d = 0;
    let reminded7d = 0;

    for (const event of events1d) {
      reminded1d += await this.notifyMembersOrLog(event.id, "1d");
    }
    for (const event of events7d) {
      reminded7d += await this.notifyMembersOrLog(event.id, "7d");
    }

    if (reminded1d + reminded7d > 0) this.notifications.kick();

    return {
      reminded1d,
      reminded7d,
      events1d: events1d.length,
      events7d: events7d.length,
    };
  }

  /** Open galleries with confirmed photos that close after `fromDays` and at most `toDays` from now. */
  private async findClosing(
    now: Date,
    fromDays: number,
    toDays: number,
  ): Promise<Array<{ id: string; galleryWindowDays: number | null }>> {
    const from = new Date(now.getTime() + fromDays * MS_PER_DAY);
    const until = new Date(now.getTime() + toDays * MS_PER_DAY);
    return this.prisma.event.findMany({
      where: {
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
        galleryClosesAt: { gt: from, lte: until },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, galleryWindowDays: true },
    });
  }

  /** One gallery's reminder. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyMembersOrLog(eventId: string, window: "1d" | "7d"): Promise<number> {
    try {
      return await this.notifyMembers(eventId, window);
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: "event.gallery_closing_reminder.failed", eventId, window },
        "Closing reminder failed for a gallery; the next run retries it",
      );
      return 0;
    }
  }

  private async notifyMembers(eventId: string, window: "1d" | "7d"): Promise<number> {
    const members = await this.prisma.eventAccess.findMany({
      where: { eventId },
      select: { userId: true },
    });
    if (members.length === 0) return 0;

    return this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.notifications.notify(
        tx,
        NotificationType.GALLERY_CLOSING,
        members.map((m) => m.userId),
        { eventId, window },
      ),
    );
  }
}
