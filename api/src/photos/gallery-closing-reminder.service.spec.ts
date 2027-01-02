import { NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { NotificationsService } from "src/notifications/notifications.service";
import { PrismaService } from "src/prisma/prisma.service";
import { GalleryClosingReminderService } from "./gallery-closing-reminder.service";

const HOUR_MS = 60 * 60 * 1000;

/** An open gallery as the fake event table holds it. */
interface FakeGallery {
  id: string;
  galleryWindowDays: number | null;
  galleryClosesAt: Date;
  photoStatuses: PhotoStatus[];
  suspendedAt?: Date;
  underReviewAt?: Date;
}

type EventRow = {
  id: string;
  timezone: string;
  galleryWindowDays: number | null;
  galleryClosesAt: Date;
  deactivatedById: string | null;
};

const HELD_FIELDS = ["suspendedAt", "underReviewAt"] as const;

const matchesDate = (value: Date, filter: Prisma.DateTimeFilter): boolean =>
  Object.entries(filter).every(([op, bound]) => {
    const at = new Date(bound as Date).getTime();
    if (op === "gt") return value.getTime() > at;
    if (op === "gte") return value.getTime() >= at;
    if (op === "lt") return value.getTime() < at;
    if (op === "lte") return value.getTime() <= at;
    throw new Error(`fake event table: unsupported date filter ${op}`);
  });

const matchesPhoto = (status: PhotoStatus, where: Prisma.PhotoWhereInput): boolean =>
  Object.entries(where).every(([field, filter]) => {
    if (field !== "status") throw new Error(`fake event table: unsupported photo filter ${field}`);
    if (typeof filter === "string") return status === filter;
    const { equals, in: within, not } = filter as Prisma.EnumPhotoStatusFilter;
    return (
      (equals === undefined || status === equals) &&
      (within === undefined || within.includes(status)) &&
      (not === undefined || status !== not)
    );
  });

/**
 * Answers `event.findMany` from a few open galleries by evaluating the where
 * clause, so a test pins which galleries a reminder pass picks rather than the
 * query that picks them. Fails loudly on a filter it does not understand.
 */
const fakeEventTable =
  (galleries: FakeGallery[]) =>
  ({ where }: { where: Prisma.EventWhereInput }): Promise<EventRow[]> =>
    Promise.resolve(
      galleries
        .filter((gallery) =>
          Object.entries(where).every(([field, filter]) => {
            if (field === "galleryClosedAt") return filter === null;
            const held = HELD_FIELDS.find((name) => name === field);
            if (held) return filter === null && !gallery[held];
            if (field === "galleryClosesAt")
              return matchesDate(gallery.galleryClosesAt, filter as Prisma.DateTimeFilter);
            if (field === "photos") {
              const { some, ...rest } = filter as Prisma.PhotoListRelationFilter;
              if (some === undefined || Object.keys(rest).length > 0) {
                throw new Error("fake event table: only photos.some is supported");
              }
              return gallery.photoStatuses.some((status) => matchesPhoto(status, some));
            }
            throw new Error(`fake event table: unsupported event filter ${field}`);
          }),
        )
        .map(({ id, galleryWindowDays, galleryClosesAt }) => ({
          id,
          galleryWindowDays,
          galleryClosesAt,
          timezone: "UTC",
          deactivatedById: null,
        })),
    );

/** A member as the query returns them, with the time zone of the phone they last used. */
const member = (userId: string, timezone?: string) => ({
  userId,
  user: { devices: timezone ? [{ timezone }] : [] },
});

describe("GalleryClosingReminderService", () => {
  const now = new Date("2026-11-08T12:00:00.000Z");
  /** The end of the day `days` after today: a gallery closes at the end of its last day. */
  const lastDayIn = (days: number) => new Date(Date.UTC(2026, 10, 8 + days, 23, 59, 59, 999));
  const event1d = { id: "e-1d", timezone: "UTC", galleryWindowDays: 7, galleryClosesAt: lastDayIn(1) };
  const event7d = { id: "e-7d", timezone: "UTC", galleryWindowDays: 14, galleryClosesAt: lastDayIn(7) };
  const shortIn7d = { ...event7d, id: "e-short", galleryWindowDays: 7 };
  const tonight = lastDayIn(0).toISOString();

  let prisma: {
    event: { findMany: jest.Mock };
    eventAccess: { findMany: jest.Mock };
    notification: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let notifications: { notify: jest.Mock; kick: jest.Mock };
  let logger: { setContext: jest.Mock; error: jest.Mock };
  let service: GalleryClosingReminderService;

  beforeEach(() => {
    prisma = {
      event: { findMany: jest.fn() },
      eventAccess: { findMany: jest.fn().mockResolvedValue([member("u1"), member("u2")]) },
      // No reminder reached anyone the day before.
      notification: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<number>) => fn({})),
    };
    notifications = {
      notify: jest.fn().mockResolvedValue(2),
      kick: jest.fn(),
    };
    logger = { setContext: jest.fn(), error: jest.fn() };
    service = new GalleryClosingReminderService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
      logger as unknown as PinoLogger,
    );
  });

  it("notifies members for the 1-day window and the 7-day window on long rolls", async () => {
    prisma.event.findMany
      .mockResolvedValueOnce([event1d, { ...event7d, galleryClosesAt: lastDayIn(1) }])
      .mockResolvedValueOnce([event7d, shortIn7d]);

    const result = await service.remindClosingGalleries(now);

    expect(result).toEqual({ reminded1d: 4, reminded7d: 2, events1d: 2, events7d: 1 });
    expect(notifications.notify).toHaveBeenCalledTimes(3);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-1d", window: "1d", until: tonight },
      { againIfNeverSent: true },
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-7d", window: "7d", until: tonight },
      { againIfNeverSent: true },
    );
    expect(notifications.kick).toHaveBeenCalledTimes(1);
  });

  it("reminds the others of an event an organizer ended, right away and in that event only", async () => {
    prisma.event.findMany
      .mockResolvedValueOnce([{ ...event1d, galleryClosesAt: new Date(Date.now() + HOUR_MS), deactivatedById: "u1" }])
      .mockResolvedValueOnce([]);
    prisma.eventAccess.findMany.mockResolvedValue([]);

    service.kick("e-1d");
    await backgroundWorkDone();

    const [query] = prisma.event.findMany.mock.calls[0] as [{ where: Prisma.EventWhereInput }];
    expect(query.where.id).toBe("e-1d");
    expect(prisma.eventAccess.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: "e-1d", user: { devices: { some: {} } }, userId: { not: "u1" } },
      }),
    );
  });

  it("says so when that reminder fails, without failing whoever asked for it", async () => {
    prisma.event.findMany.mockRejectedValue(new Error("connection reset"));

    service.kick("e-1d");
    await backgroundWorkDone();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery_closing_reminder.failed", eventId: "e-1d" }),
      expect.any(String),
    );
  });

  it("skips kick when every notify is a dedupe no-op", async () => {
    prisma.event.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    notifications.notify.mockResolvedValue(0);

    const result = await service.remindClosingGalleries(now);

    expect(result).toEqual({ reminded1d: 0, reminded7d: 0, events1d: 0, events7d: 0 });
    expect(notifications.kick).not.toHaveBeenCalled();
  });

  it("queries open galleries with confirmed photos inside each window", async () => {
    prisma.event.findMany.mockResolvedValue([]);

    await service.remindClosingGalleries(now);

    // An hour either way: the day in between can be 23 or 25 hours long.
    const inHours = (hours: number) => new Date(now.getTime() + hours * HOUR_MS);
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(1, {
      where: {
        galleryClosedAt: null,
        suspendedAt: null,
        galleryClosesAt: { gt: now, lte: inHours(49) },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, timezone: true, galleryWindowDays: true, galleryClosesAt: true, deactivatedById: true },
    });
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        galleryClosedAt: null,
        suspendedAt: null,
        galleryClosesAt: { gt: inHours(167), lte: inHours(193) },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, timezone: true, galleryWindowDays: true, galleryClosesAt: true, deactivatedById: true },
    });
  });

  it("reminds people while the event is under review, which doesn't stop its clock, but not while it is suspended", async () => {
    const closing = { galleryWindowDays: 7, galleryClosesAt: lastDayIn(1), photoStatuses: [PhotoStatus.READY] };
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        { ...closing, id: "e-review", underReviewAt: now },
        { ...closing, id: "e-suspended", suspendedAt: now },
      ]),
    );

    const result = await service.remindClosingGalleries(now);

    expect(result).toMatchObject({ events1d: 1 });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify.mock.calls[0]).toContainEqual(expect.objectContaining({ eventId: "e-review" }));
  });

  it("does not send the 7-day reminder to a gallery that closes tomorrow", async () => {
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        {
          id: "e-tomorrow",
          galleryWindowDays: 14,
          galleryClosesAt: lastDayIn(1),
          photoStatuses: [PhotoStatus.READY],
        },
      ]),
    );

    const result = await service.remindClosingGalleries(now);

    expect(result).toMatchObject({ reminded1d: 2, events1d: 1 });
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-tomorrow", window: "1d", until: tonight },
      { againIfNeverSent: true },
    );
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it("skips a gallery whose only photos are PENDING slots", async () => {
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        {
          id: "e-pending",
          galleryWindowDays: 7,
          galleryClosesAt: lastDayIn(1),
          photoStatuses: [PhotoStatus.PENDING, PhotoStatus.PENDING],
        },
      ]),
    );

    await expect(service.remindClosingGalleries(now)).resolves.toEqual({
      reminded1d: 0,
      reminded7d: 0,
      events1d: 0,
      events7d: 0,
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it("keeps reminding the other galleries when notifying one fails", async () => {
    prisma.event.findMany.mockResolvedValueOnce([{ ...event1d, id: "e-broken" }, event1d]);
    prisma.event.findMany.mockResolvedValueOnce([]);
    notifications.notify.mockRejectedValueOnce(new Error("bad push payload")).mockResolvedValue(2);

    await expect(service.remindClosingGalleries(now)).resolves.toMatchObject({ reminded1d: 2, events1d: 2 });
    expect(notifications.notify).toHaveBeenLastCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-1d", window: "1d", until: tonight },
      { againIfNeverSent: true },
    );
    expect(notifications.kick).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery_closing_reminder.failed", eventId: "e-broken", window: "1d" }),
      expect.any(String),
    );
  });

  it("picks the reminder by the gallery's last day on the event's calendar", async () => {
    const gallery = (id: string, galleryClosesAt: Date): FakeGallery => ({
      id,
      galleryWindowDays: 14,
      galleryClosesAt,
      photoStatuses: [PhotoStatus.READY],
    });
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        ...[0, 1, 2, 6, 7, 8].map((days) => gallery(`last-day-in-${days}`, lastDayIn(days))),
        // Closes at exactly midnight tonight: today is its last day.
        gallery("midnight", new Date("2026-11-09T00:00:00.000Z")),
      ]),
    );

    await expect(service.remindClosingGalleries(now)).resolves.toMatchObject({ events1d: 3, events7d: 1 });
    expect(notifications.notify.mock.calls.map((call: unknown[]) => call[3])).toEqual([
      { eventId: "last-day-in-0", window: "today", until: tonight },
      { eventId: "last-day-in-1", window: "1d", until: tonight },
      { eventId: "midnight", window: "today", until: tonight },
      { eventId: "last-day-in-7", window: "7d", until: tonight },
    ]);
  });

  it("reminds each member from 09:00 on their own clock", async () => {
    // Noon at the event, 04:00 in Vancouver.
    prisma.event.findMany.mockResolvedValueOnce([event1d]).mockResolvedValueOnce([event7d]);
    prisma.eventAccess.findMany.mockResolvedValue([member("asleep", "America/Vancouver"), member("unknown")]);

    await service.remindClosingGalleries(now);

    expect(notifications.notify.mock.calls.map(([, , userIds]) => userIds as string[])).toEqual([
      ["unknown"],
      ["unknown"],
    ]);
  });

  it("queues nothing and does not kick for a gallery with no members left", async () => {
    prisma.event.findMany.mockResolvedValueOnce([event1d]).mockResolvedValueOnce([event7d]);
    prisma.eventAccess.findMany.mockResolvedValue([]);

    await expect(service.remindClosingGalleries(now)).resolves.toEqual({
      reminded1d: 0,
      reminded7d: 0,
      events1d: 1,
      events7d: 1,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(notifications.kick).not.toHaveBeenCalled();
  });
});
