import { Injectable } from "@nestjs/common";
import { Event, NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { trackBackgroundWork } from "src/common/shutdown/background-work";
import { NotificationsService } from "src/notifications/notifications.service";
import {
  daysUntilLastGalleryDay,
  membersToNotify,
  noticeMemberSelect,
  openedSince,
} from "src/plans/gallery-notice-hours";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";

/** What one open-notify pass queued. */
export interface GalleryOpenNotifyResult {
  /** New `GALLERY_OPENED` outbox rows. */
  notified: number;
  /** Galleries still open whose open time fell in the lookback window, without those whose closing reminder is due. */
  events: number;
}

type OpenedGallery = Pick<Event, "id" | "timezone" | "galleryOpensAt" | "galleryClosesAt">;

/**
 * Whether its members hear today, or heard yesterday, that it closes (GalleryClosingReminderService):
 * that says it is open too, and one push a morning is enough.
 */
const hasClosingReminder = (
  event: Pick<Event, "timezone" | "galleryClosesAt"> & { photos: unknown[] },
  now: Date,
): boolean => {
  const { timezone, galleryClosesAt, photos } = event;
  return (
    galleryClosesAt !== null && photos.length > 0 && daysUntilLastGalleryDay({ timezone, galleryClosesAt }, now) <= 1
  );
};

/**
 * Queues the gallery-opened push from EV-141 / design 07.3: one notice per
 * member who was on the roll before `galleryOpensAt`. A gallery opens at
 * midnight, so the push waits until 09:00 where each member is; one that
 * opens during the day (its event was moved to today) is announced at once by
 * `kick` (gallery-notice-hours.ts). People who join after it opens, before 09:00
 * included, get none: they came to an open event. Dedupe `gallery_opened:<eventId>:<userId>` makes reruns
 * and schedule moves while upcoming safe. A gallery whose notify throws is
 * logged and the pass carries on with the rest; later passes retry it for as
 * long as the lookback still finds it.
 */
@Injectable()
export class GalleryOpenNotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** In the transaction that moves an event to today: whoever moves it knows that it opens, so only the others are told. */
  leaveOut(tx: Prisma.TransactionClient, eventId: string, userId: string): Promise<void> {
    return this.notifications.leaveOut(tx, NotificationType.GALLERY_OPENED, userId, { eventId });
  }

  /**
   * After an event was moved to today and its gallery opened with it: announce
   * it now rather than at the next pass. Never throws and never waits; a
   * stopping API does wait for it.
   */
  kick(eventId: string): void {
    trackBackgroundWork(this.notifyOpenedGalleries(new Date(), eventId)).catch((error: unknown) =>
      this.logFailure(error, eventId),
    );
  }

  /** One pass over every gallery that opened lately, or over one event's. */
  async notifyOpenedGalleries(now: Date = new Date(), eventId?: string): Promise<GalleryOpenNotifyResult> {
    const events = await this.prisma.event.findMany({
      where: {
        ...(eventId && { id: eventId }),
        galleryOpensAt: { lte: now, gt: openedSince(now) },
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
      },
      select: {
        id: true,
        timezone: true,
        galleryOpensAt: true,
        galleryClosesAt: true,
        galleryClosedAt: true,
        photos: { where: { status: PhotoStatus.READY }, take: 1, select: { id: true } },
      },
    });
    // A gallery past its close time is closed even before the close job sets
    // galleryClosedAt, so it gets no "gallery opened" push.
    const open = events.filter(
      (event) => galleryStateOf(event, now) === GALLERY_STATES.OPEN && !hasClosingReminder(event, now),
    );

    let notified = 0;
    for (const event of open) {
      notified += await this.notifyMembersOrLog(event, now);
    }

    if (notified > 0) this.notifications.kick();

    return { notified, events: open.length };
  }

  /** One gallery's push. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyMembersOrLog(gallery: OpenedGallery, now: Date): Promise<number> {
    try {
      return await this.notifyMembers(gallery, now);
    } catch (error) {
      this.logFailure(error, gallery.id);
      return 0;
    }
  }

  private logFailure(error: unknown, eventId: string): void {
    this.logger.error(
      { err: error as Error, event: "event.gallery_open_notify.failed", eventId },
      "Gallery opened push failed for a gallery; the next run retries it",
    );
  }

  private async notifyMembers(gallery: OpenedGallery, now: Date): Promise<number> {
    const { id: eventId, galleryOpensAt, galleryClosesAt } = gallery;
    const members = await this.prisma.eventAccess.findMany({
      where: { eventId, createdAt: { lte: galleryOpensAt } },
      select: noticeMemberSelect,
    });
    const userIds = membersToNotify(members, gallery, galleryOpensAt, now);
    if (userIds.length === 0) return 0;

    return this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.notifications.notify(tx, NotificationType.GALLERY_OPENED, userIds, {
        eventId,
        ...(galleryClosesAt && { until: galleryClosesAt.toISOString() }),
      }),
    );
  }
}
