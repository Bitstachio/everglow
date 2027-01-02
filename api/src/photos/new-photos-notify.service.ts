import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  PhotoStatus,
  Prisma,
} from "generated/prisma/client";
import { DateTime } from "luxon";
import { PinoLogger } from "nestjs-pino";
import { PhotosByUploader, othersAddedSinceJoining } from "src/notifications/new-photos-push";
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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Members looked at in one go. A query names up to four keys for each, and
 * Postgres takes at most 32,767 values in one query.
 */
const MEMBERS_AT_ONCE = 5000;

const eventSelect = {
  id: true,
  timezone: true,
  galleryWindowDays: true,
  galleryOpensAt: true,
  galleryClosesAt: true,
  _count: { select: { eventAccesses: true } },
} satisfies Prisma.EventSelect;
type NewPhotosEvent = Prisma.EventGetPayload<{ select: typeof eventSelect }>;

const memberSelect = { ...noticeMemberSelect, eventId: true, createdAt: true } satisfies Prisma.EventAccessSelect;
type Member = Prisma.EventAccessGetPayload<{ select: typeof memberSelect }>;
/** A member, with the time where they are, and whether the opening job can still tell them that the event opened. */
type MemberAtNoon = Member & { local: DateTime; mayHearItOpened: boolean };

/** Events in groups of at most `size` members together. One with more is a group of its own. */
const inGroups = (events: NewPhotosEvent[], size: number): NewPhotosEvent[][] => {
  const groups: NewPhotosEvent[][] = [];
  let members = 0;
  for (const event of events) {
    const count = event._count.eventAccesses;
    if (groups.length === 0 || members + count > size) {
      groups.push([]);
      members = 0;
    }
    groups[groups.length - 1].push(event);
    members += count;
  }
  return groups;
};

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

  /** One pass. The same few queries for each group of members, and more only for an event with someone to tell. */
  async notifyNewPhotos(now: Date = new Date(), membersAtOnce = MEMBERS_AT_ONCE): Promise<NewPhotosNotifyResult> {
    let notified = 0;
    let events = 0;
    for (const group of inGroups(await this.findEvents(now), membersAtOnce)) {
      const members = await this.membersAtNoon(group, now);
      events += new Set(members.map(({ eventId }) => eventId)).size;
      for (const [eventId, userIds] of await this.withNews(await this.withoutPushToday(members, now))) {
        notified += await this.notifyOrLog(eventId, userIds);
      }
    }
    if (notified > 0) this.notifications.kick();
    return { notified, events };
  }

  /** Every event this may be the day for. */
  private async findEvents(now: Date): Promise<NewPhotosEvent[]> {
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
      select: eventSelect,
    });
    return events.filter((event) => isNewPhotosDay(event, now));
  }

  /**
   * The members with a phone for whom it is noon. As for the gallery pushes,
   * someone whose phone never told its time zone is taken to be where the
   * event is.
   */
  private async membersAtNoon(events: NewPhotosEvent[], now: Date): Promise<MemberAtNoon[]> {
    const hour = this.configService.get<number>("notifications.newPhotosHour") ?? DEFAULT_NEW_PHOTOS_HOUR;
    const eventById = new Map(events.map((event) => [event.id, event]));
    const members = await this.prisma.eventAccess.findMany({
      where: { eventId: { in: [...eventById.keys()] }, user: { devices: { some: {} } } },
      select: memberSelect,
    });
    return members.flatMap((member) => {
      const event = eventById.get(member.eventId);
      if (!event) return [];
      const local = DateTime.fromJSDate(now, { zone: member.user.devices[0]?.timezone ?? event.timezone });
      if (local.hour < hour || local.hour >= hour + NEW_PHOTOS_HOURS) return [];
      const mayHearItOpened = member.createdAt <= event.galleryOpensAt && event.galleryOpensAt > openedSince(now);
      return [{ ...member, local, mayHearItOpened }];
    });
  }

  /**
   * Leaves out who had this push or has it coming, and who hears today, on
   * their own clock, that the event opened or closes. An opening can come on
   * the second day: when the event was moved to today late in the evening, for
   * a guest far to the east, or after a review or an outage. The opening job
   * may run at this very moment, so someone it can still tell and hasn't told
   * yet waits too: whichever job is first, only the opening goes out.
   */
  private async withoutPushToday(members: MemberAtNoon[], now: Date): Promise<MemberAtNoon[]> {
    if (members.length === 0) return [];
    const { GALLERY_OPENED, GALLERY_CLOSING, NEW_PHOTOS } = NOTIFICATION_CATALOGUE;
    const keysOf = ({ userId, eventId }: Member) => ({
      own: NEW_PHOTOS.dedupeKey(userId, { eventId }),
      opened: GALLERY_OPENED.dedupeKey(userId, { eventId }),
      closing: (["1d", "7d"] as const).map((window) => GALLERY_CLOSING.dedupeKey(userId, { eventId, window })),
    });
    const keys = members.map(keysOf);
    const rows = await this.prisma.notification.findMany({
      where: {
        OR: [
          { dedupeKey: { in: keys.flatMap(({ opened, closing }) => [opened, ...closing]) } },
          {
            dedupeKey: { in: keys.map(({ own }) => own) },
            // `notify` decides about any other: it may never have reached them.
            OR: [
              { status: NotificationStatus.PENDING },
              { deliveries: { some: { status: { not: NotificationDeliveryStatus.FAILED } } } },
              // They could see none of the photos at an earlier pass this noon. The next one is tomorrow.
              { lastError: "nothing_to_see", createdAt: { gt: new Date(now.getTime() - 12 * HOUR_MS) } },
            ],
          },
        ],
      },
      select: { dedupeKey: true, status: true, sentAt: true },
    });
    const rowByKey = new Map(rows.map((row) => [row.dedupeKey, row]));
    return members.filter((member, index) => {
      const { own, opened, closing } = keys[index];
      if (rowByKey.has(own) || (member.mayHearItOpened && !rowByKey.has(opened))) return false;
      return ![opened, ...closing].some((key) => {
        const row = rowByKey.get(key);
        if (!row) return false;
        if (row.status === NotificationStatus.PENDING) return true;
        const { zone } = member.local;
        return row.sentAt !== null && DateTime.fromJSDate(row.sentAt, { zone }).hasSame(member.local, "day");
      });
    });
  }

  /**
   * By event, the members someone else added a photo for. Who added photos and
   * when is enough here: whether someone can see them is for the sender, which
   * counts for each person as it sends.
   */
  private async withNews(members: MemberAtNoon[]): Promise<Map<string, string[]>> {
    const toTell = new Map<string, string[]>();
    if (members.length === 0) return toTell;
    const uploaders = await this.prisma.photo.groupBy({
      by: ["eventId", "addedById"],
      where: { eventId: { in: [...new Set(members.map(({ eventId }) => eventId))] }, status: PhotoStatus.READY },
      _max: { createdAt: true },
    });
    const byEvent = new Map<string, PhotosByUploader[]>();
    for (const uploader of uploaders) {
      const others = byEvent.get(uploader.eventId);
      if (others) others.push(uploader);
      else byEvent.set(uploader.eventId, [uploader]);
    }
    for (const member of members) {
      const { eventId, userId } = member;
      if (!othersAddedSinceJoining(byEvent.get(eventId) ?? [], member)) continue;
      const userIds = toTell.get(eventId);
      if (userIds) userIds.push(userId);
      else toTell.set(eventId, [userId]);
    }
    return toTell;
  }

  /** One event's pushes. A failure is logged, counts as 0 and does not stop the pass. */
  private async notifyOrLog(eventId: string, userIds: string[]): Promise<number> {
    try {
      return await this.prisma.$transaction((tx: Prisma.TransactionClient) =>
        this.notifications.notify(tx, NotificationType.NEW_PHOTOS, userIds, { eventId }, { againIfNeverSent: true }),
      );
    } catch (error) {
      this.logger.error(
        { err: error as Error, event: "event.new_photos_notify.failed", eventId },
        "New photos push failed for an event; the next run retries it",
      );
      return 0;
    }
  }
}
