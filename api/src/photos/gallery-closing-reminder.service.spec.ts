import { NotificationType, PhotoStatus, Prisma } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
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
}

const OPEN_STATE_FIELDS = ["galleryClosedAt", "deactivatedAt", "suspendedAt", "underReviewAt"];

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
  ({ where }: { where: Prisma.EventWhereInput }): Promise<Array<{ id: string; galleryWindowDays: number | null }>> =>
    Promise.resolve(
      galleries
        .filter((gallery) =>
          Object.entries(where).every(([field, filter]) => {
            if (OPEN_STATE_FIELDS.includes(field)) return filter === null;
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
        .map(({ id, galleryWindowDays }) => ({ id, galleryWindowDays })),
    );

describe("GalleryClosingReminderService", () => {
  const now = new Date("2026-11-08T12:00:00.000Z");
  const event1d = { id: "e-1d", galleryWindowDays: 7 };
  const event7d = { id: "e-7d", galleryWindowDays: 14 };
  const shortIn7d = { id: "e-short", galleryWindowDays: 7 };

  let prisma: {
    event: { findMany: jest.Mock };
    eventAccess: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let notifications: { notify: jest.Mock; kick: jest.Mock };
  let logger: { setContext: jest.Mock; error: jest.Mock };
  let service: GalleryClosingReminderService;

  beforeEach(() => {
    prisma = {
      event: { findMany: jest.fn() },
      eventAccess: { findMany: jest.fn().mockResolvedValue([{ userId: "u1" }, { userId: "u2" }]) },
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
    prisma.event.findMany.mockResolvedValueOnce([event1d, event7d]).mockResolvedValueOnce([event7d, shortIn7d]);

    const result = await service.remindClosingGalleries(now);

    expect(result).toEqual({ reminded1d: 4, reminded7d: 2, events1d: 2, events7d: 1 });
    expect(notifications.notify).toHaveBeenCalledTimes(3);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-1d", window: "1d" },
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-7d", window: "7d" },
    );
    expect(notifications.kick).toHaveBeenCalledTimes(1);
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

    const oneDayUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const sixDaysFrom = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000);
    const sevenDayUntil = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(1, {
      where: {
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
        galleryClosesAt: { gt: now, lte: oneDayUntil },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, galleryWindowDays: true },
    });
    expect(prisma.event.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        galleryClosedAt: null,
        deactivatedAt: null,
        suspendedAt: null,
        underReviewAt: null,
        galleryClosesAt: { gt: sixDaysFrom, lte: sevenDayUntil },
        photos: { some: { status: PhotoStatus.READY } },
      },
      select: { id: true, galleryWindowDays: true },
    });
  });

  it("does not send the 7-day reminder to a gallery that closes within a day", async () => {
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        {
          id: "e-tomorrow",
          galleryWindowDays: 14,
          galleryClosesAt: new Date(now.getTime() + 20 * HOUR_MS),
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
      { eventId: "e-tomorrow", window: "1d" },
    );
    expect(notifications.notify).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), {
      eventId: "e-tomorrow",
      window: "7d",
    });
  });

  it("skips a gallery whose only photos are PENDING slots", async () => {
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        {
          id: "e-pending",
          galleryWindowDays: 7,
          galleryClosesAt: new Date(now.getTime() + 20 * HOUR_MS),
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
    prisma.event.findMany.mockResolvedValueOnce([{ id: "e-broken", galleryWindowDays: 7 }, event1d]);
    prisma.event.findMany.mockResolvedValueOnce([]);
    notifications.notify.mockRejectedValueOnce(new Error("bad push payload")).mockResolvedValue(2);

    await expect(service.remindClosingGalleries(now)).resolves.toMatchObject({ reminded1d: 2, events1d: 2 });
    expect(notifications.notify).toHaveBeenLastCalledWith(
      expect.anything(),
      NotificationType.GALLERY_CLOSING,
      ["u1", "u2"],
      { eventId: "e-1d", window: "1d" },
    );
    expect(notifications.kick).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery_closing_reminder.failed", eventId: "e-broken", window: "1d" }),
      expect.any(String),
    );
  });

  it("sends the 7-day reminder only while 6 to 7 days are left", async () => {
    const longGallery = (id: string, hoursLeft: number): FakeGallery => ({
      id,
      galleryWindowDays: 14,
      galleryClosesAt: new Date(now.getTime() + hoursLeft * HOUR_MS),
      photoStatuses: [PhotoStatus.READY],
    });
    prisma.event.findMany.mockImplementation(
      fakeEventTable([
        longGallery("e-7d-left", 7 * 24),
        longGallery("e-6d-12h-left", 6 * 24 + 12),
        longGallery("e-6d-left", 6 * 24),
        longGallery("e-3d-left", 3 * 24),
      ]),
    );

    await expect(service.remindClosingGalleries(now)).resolves.toMatchObject({ events1d: 0, events7d: 2 });
    expect(notifications.notify.mock.calls.map((call: unknown[]) => call[3])).toEqual([
      { eventId: "e-7d-left", window: "7d" },
      { eventId: "e-6d-12h-left", window: "7d" },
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
