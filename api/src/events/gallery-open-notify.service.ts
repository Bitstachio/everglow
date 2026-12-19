import { Injectable } from "@nestjs/common";
import { NotificationType, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { NotificationsService } from "src/notifications/notifications.service";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { PrismaService } from "src/prisma/prisma.service";

/** What one open-notify pass queued. */
export interface GalleryOpenNotifyResult {
  /** New `GALLERY_OPENED` outbox rows. */
  notified: number;
  /** Galleries still open whose open time fell in the lookback window. */
  events: number;
}

/** How far back a pass looks for galleries that just opened. */
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * Queues the gallery-opened push from EV-141 / design 07.3: one notice per
 * member who was on the roll before `galleryOpensAt`. People who join after
 * it opens get none. Dedupe `gallery_opened:<eventId>:<userId>` makes reruns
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

  async notifyOpenedGalleries(now: Date = new Date()): Promise<GalleryOpenNotifyResult> {
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const events = await this.prisma.event.findMany({
      where: {
        galleryOpensAt: { lte: now, gt: since },
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
      },
      select: { id: true, galleryOpensAt: true, galleryClosesAt: true, galleryClosedAt: true },
    });
    // A gallery past its close time is closed even before the close job sets
    // galleryClosedAt, so it gets no "gallery opened" push.
    const open = events.filter((event) => galleryStateOf(event, now) === GALLERY_STATES.OPEN);

    let notified = 0;
    for (const event of open) {
      notified += await this.notifyMembersOrLog(event.id, event.galleryOpensAt);
    }

    if (notified > 0) this.notifications.kick();

    return { notified, events: open.length };
  }

  /** One gallery's push. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyMembersOrLog(eventId: string, galleryOpensAt: Date): Promise<number> {
    try {
      return await this.notifyMembers(eventId, galleryOpensAt);
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: "event.gallery_open_notify.failed", eventId },
        "Gallery opened push failed for a gallery; the next run retries it",
      );
      return 0;
    }
  }

  private async notifyMembers(eventId: string, galleryOpensAt: Date): Promise<number> {
    const members = await this.prisma.eventAccess.findMany({
      where: { eventId, createdAt: { lte: galleryOpensAt } },
      select: { userId: true },
    });
    if (members.length === 0) return 0;

    return this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.notifications.notify(
        tx,
        NotificationType.GALLERY_OPENED,
        members.map((m) => m.userId),
        { eventId },
      ),
    );
  }
}
