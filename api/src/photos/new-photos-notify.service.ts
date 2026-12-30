import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NotificationStatus, NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { DateTime } from "luxon";
import { PinoLogger } from "nestjs-pino";
import { othersAddedSinceJoining } from "src/notifications/new-photos-push";
import { NOTIFICATION_CATALOGUE } from "src/notifications/notification-catalogue";
import {
  DEFAULT_NEW_PHOTOS_HOUR,
  DEFAULT_NOTIFICATION_RETENTION_DAYS,
  NEW_PHOTOS_HOURS,
} from "src/notifications/notifications.constants";
import { NotificationsService } from "src/notifications/notifications.service";
import { isNewPhotosDay, noticeMemberSelect, openedSince } from "src/plans/gallery-notice-hours";
import { PrismaService } from "src/prisma/prisma.service";

/** What one pass queued. */
export interface NewPhotosNotifyResult {
  /** `NEW_PHOTOS` pushes queued. */
  notified: number;
  /** Events with photos in which it was noon for someone. */
  events: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const memberSelect = { ...noticeMemberSelect, createdAt: true } satisfies Prisma.EventAccessSelect;
type Member = Prisma.EventAccessGetPayload<{ select: typeof memberSelect }>;
/** A member, with the time where they are, and whether the opening job can still tell them that the event opened. */
type MemberAtNoon = Member & { local: DateTime; mayHearItOpened: boolean };

/**
 * Tells people that others added photos to their event (EV-142): one push per
 * person and event, ever, at noon where they are, from the event's second day
 * on. Most people add their photos during the event and look at the others'
 * the day after; at noon they are awake, and hours past the 09:00 pushes.
 *
 * Someone nobody has added anything for yet is asked about again every noon,
 * until the closing reminders start. No push about the event's schedule and
 * this one on the same day: this one waits. An event whose queueing throws is
 * logged, and the pass carries on with the rest.
 */
@Injectable()
export class NewPhotosNotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  isEnabled(): boolean {
    return this.configService.get<boolean>("notifications.newPhotosEnabled") ?? true;
  }

  async notifyNewPhotos(now: Date = new Date()): Promise<NewPhotosNotifyResult> {
    let notified = 0;
    let events = 0;
    for (const { eventAccesses, ...event } of await this.findEvents(now)) {
      const members = this.membersAtNoon(eventAccesses, event, now);
      if (members.length === 0) continue;
      events += 1;
      notified += await this.notifyMembersOrLog(event.id, members);
    }
    if (notified > 0) this.notifications.kick();
    return { notified, events };
  }

  /** Every event this may be the day for, with its members who have a phone. The same few queries for any number. */
  private async findEvents(now: Date) {
    const retentionDays =
      this.configService.get<number>("notifications.retentionDays") ?? DEFAULT_NOTIFICATION_RETENTION_DAYS;
    const events = await this.prisma.event.findMany({
      where: {
        // Later, the row that says someone had theirs may be deleted, and they would get another.
        galleryOpensAt: { lt: now, gt: new Date(now.getTime() - retentionDays * DAY_MS) },
        OR: [{ galleryClosesAt: null }, { galleryClosesAt: { gt: now } }],
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: {
        id: true,
        timezone: true,
        galleryWindowDays: true,
        galleryOpensAt: true,
        galleryClosesAt: true,
        eventAccesses: { where: { user: { devices: { some: {} } } }, select: memberSelect },
      },
    });
    return events.filter((event) => isNewPhotosDay(event, now));
  }

  /** As for the gallery pushes, someone whose phone never told its time zone is taken to be where the event is. */
  private membersAtNoon(
    members: Member[],
    event: { timezone: string; galleryOpensAt: Date },
    now: Date,
  ): MemberAtNoon[] {
    const hour = this.configService.get<number>("notifications.newPhotosHour") ?? DEFAULT_NEW_PHOTOS_HOUR;
    return members
      .map((member) => ({
        ...member,
        local: DateTime.fromJSDate(now, { zone: member.user.devices[0]?.timezone ?? event.timezone }),
        mayHearItOpened: member.createdAt <= event.galleryOpensAt && event.galleryOpensAt > openedSince(now),
      }))
      .filter(({ local }) => local.hour >= hour && local.hour < hour + NEW_PHOTOS_HOURS);
  }

  /** One event's pushes. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyMembersOrLog(eventId: string, members: MemberAtNoon[]): Promise<number> {
    try {
      return await this.notifyMembers(eventId, members);
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: "event.new_photos_notify.failed", eventId },
        "New photos push failed for an event; the next run retries it",
      );
      return 0;
    }
  }

  private async notifyMembers(eventId: string, members: MemberAtNoon[]): Promise<number> {
    // Who added photos and when: enough for everyone in the event. Whether they can see them is for the sender,
    // which counts for each person as it sends.
    const uploaders = await this.prisma.photo.groupBy({
      by: ["addedById"],
      where: { eventId, status: PhotoStatus.READY },
      _max: { createdAt: true },
    });
    const withNews = members.filter((member) => othersAddedSinceJoining(uploaders, member));
    if (withNews.length === 0) return 0;

    const waiting = await this.hearsOfScheduleToday(eventId, withNews);
    const userIds = withNews.map(({ userId }) => userId).filter((userId) => !waiting.has(userId));
    if (userIds.length === 0) return 0;

    return this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.notifications.notify(tx, NotificationType.NEW_PHOTOS, userIds, { eventId }, { againIfNeverSent: true }),
    );
  }

  /**
   * Who hears today, on their own clock, that this event opened or closes. An
   * opening can come on the second day: when the event was moved to today late
   * in the evening, for a guest far to the east, or after a review or an
   * outage. The opening job may run at this very moment, so someone it can
   * still tell and hasn't told yet counts too: whichever job is first, only
   * the opening goes out.
   */
  private async hearsOfScheduleToday(eventId: string, members: MemberAtNoon[]): Promise<Set<string>> {
    const { GALLERY_OPENED, GALLERY_CLOSING } = NOTIFICATION_CATALOGUE;
    const rows = await this.prisma.notification.findMany({
      where: {
        dedupeKey: {
          in: members.flatMap(({ userId }) => [
            GALLERY_OPENED.dedupeKey(userId, { eventId }),
            GALLERY_CLOSING.dedupeKey(userId, { eventId, window: "1d" }),
            GALLERY_CLOSING.dedupeKey(userId, { eventId, window: "7d" }),
          ]),
        },
      },
      select: { userId: true, type: true, status: true, sentAt: true },
    });
    const hears = members.filter(({ userId, local, mayHearItOpened }) => {
      const own = rows.filter((row) => row.userId === userId);
      if (mayHearItOpened && !own.some(({ type }) => type === NotificationType.GALLERY_OPENED)) return true;
      return own.some(
        ({ status, sentAt }) =>
          status === NotificationStatus.PENDING ||
          (sentAt !== null && DateTime.fromJSDate(sentAt, { zone: local.zone }).hasSame(local, "day")),
      );
    });
    return new Set(hears.map(({ userId }) => userId));
  }
}
