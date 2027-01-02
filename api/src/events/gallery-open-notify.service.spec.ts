import { NotificationType } from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { NotificationsService } from "src/notifications/notifications.service";
import { PrismaService } from "src/prisma/prisma.service";
import { noticeMemberSelect } from "src/plans/gallery-notice-hours";
import { GalleryOpenNotifyService } from "./gallery-open-notify.service";

/** A member as the query returns them, with the time zone of the phone they last used. */
const member = (userId: string, timezone?: string) => ({
  userId,
  user: { devices: timezone ? [{ timezone }] : [] },
});

describe("GalleryOpenNotifyService", () => {
  const now = new Date("2026-11-08T12:00:00.000Z");
  const opensAt = new Date("2026-11-08T11:30:00.000Z");

  /** Open since half an hour ago, at noon in its own time zone. */
  const opened = (id: string) => ({
    id,
    timezone: "UTC",
    galleryOpensAt: opensAt,
    galleryClosesAt: null as Date | null,
    galleryClosedAt: null,
    photos: [] as { id: string }[],
  });

  let prisma: {
    event: { findMany: jest.Mock };
    eventAccess: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let notifications: { notify: jest.Mock; kick: jest.Mock };
  let logger: { setContext: jest.Mock; error: jest.Mock };
  let service: GalleryOpenNotifyService;

  beforeEach(() => {
    prisma = {
      event: { findMany: jest.fn().mockResolvedValue([opened("e1")]) },
      eventAccess: { findMany: jest.fn().mockResolvedValue([member("u1")]) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<number>) => fn({})),
    };
    notifications = { notify: jest.fn().mockResolvedValue(1), kick: jest.fn() };
    logger = { setContext: jest.fn(), error: jest.fn() };
    service = new GalleryOpenNotifyService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
      logger as unknown as PinoLogger,
    );
  });

  it("notifies members who joined at or before the open time", async () => {
    const result = await service.notifyOpenedGalleries(now);

    expect(result).toEqual({ notified: 1, events: 1 });
    expect(prisma.eventAccess.findMany).toHaveBeenCalledWith({
      where: { eventId: "e1", createdAt: { lte: opensAt } },
      select: noticeMemberSelect,
    });
    expect(notifications.notify).toHaveBeenCalledWith(expect.anything(), NotificationType.GALLERY_OPENED, ["u1"], {
      eventId: "e1",
    });
    expect(notifications.kick).toHaveBeenCalledTimes(1);
  });

  it("skips kick when nothing new is queued", async () => {
    prisma.event.findMany.mockResolvedValue([]);
    const result = await service.notifyOpenedGalleries(now);
    expect(result).toEqual({ notified: 0, events: 0 });
    expect(notifications.kick).not.toHaveBeenCalled();
  });

  it("only looks at galleries that opened in the last 48 hours and are not closed, deactivated, suspended or under review", async () => {
    await service.notifyOpenedGalleries(now);

    const [query] = prisma.event.findMany.mock.calls[0] as [{ where: unknown }];
    expect(query.where).toEqual({
      galleryOpensAt: { lte: now, gt: new Date("2026-11-06T12:00:00.000Z") },
      galleryClosedAt: null,
      deactivatedAt: null,
      suspendedAt: null,
      underReviewAt: null,
    });
  });

  it("queues nothing and opens no transaction for an event with nobody on the roll before it opened", async () => {
    prisma.eventAccess.findMany.mockResolvedValue([]);

    const result = await service.notifyOpenedGalleries(now);

    expect(result).toEqual({ notified: 0, events: 1 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(notifications.kick).not.toHaveBeenCalled();
  });

  it("adds up notices across events and kicks the sender once", async () => {
    prisma.event.findMany.mockResolvedValue([opened("e1"), opened("e2")]);
    prisma.eventAccess.findMany
      .mockResolvedValueOnce([member("u1"), member("u2")])
      .mockResolvedValueOnce([member("u3")]);
    notifications.notify.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const result = await service.notifyOpenedGalleries(now);

    expect(result).toEqual({ notified: 3, events: 2 });
    expect(notifications.notify).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      NotificationType.GALLERY_OPENED,
      ["u1", "u2"],
      { eventId: "e1" },
    );
    expect(notifications.notify).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      NotificationType.GALLERY_OPENED,
      ["u3"],
      { eventId: "e2" },
    );
    expect(notifications.kick).toHaveBeenCalledTimes(1);
  });

  it("does not kick the sender when every notice was already queued by an earlier run", async () => {
    // notify counts only new rows: the dedupe key makes a repeat a no-op.
    notifications.notify.mockResolvedValue(0);

    const result = await service.notifyOpenedGalleries(now);

    expect(result).toEqual({ notified: 0, events: 1 });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.kick).not.toHaveBeenCalled();
  });

  it("keeps notifying the other galleries when one fails, and tries that one again on the next pass", async () => {
    const failure = new Error("db down");
    prisma.event.findMany.mockResolvedValue([opened("e1"), opened("e2"), opened("e3")]);
    notifications.notify.mockResolvedValueOnce(1).mockRejectedValueOnce(failure).mockResolvedValueOnce(1);
    const notifiedEvents = () =>
      notifications.notify.mock.calls.map(([, , , params]) => (params as { eventId: string }).eventId);

    await expect(service.notifyOpenedGalleries(now)).resolves.toEqual({ notified: 2, events: 3 });

    expect(notifiedEvents()).toEqual(["e1", "e2", "e3"]);
    expect(notifications.kick).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      { err: failure, event: "event.gallery_open_notify.failed", eventId: "e2" },
      expect.any(String),
    );

    // The next pass: the dedupe key makes e1 and e3 no-ops, and e2 goes out.
    notifications.notify.mockClear();
    notifications.notify.mockResolvedValueOnce(0).mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(service.notifyOpenedGalleries(new Date(now.getTime() + 15 * 60_000))).resolves.toEqual({
      notified: 1,
      events: 3,
    });
    expect(notifiedEvents()).toEqual(["e1", "e2", "e3"]);
  });

  it("carries on when reading one gallery's members fails", async () => {
    prisma.event.findMany.mockResolvedValue([opened("e1"), opened("e2")]);
    prisma.eventAccess.findMany.mockRejectedValueOnce(new Error("db down"));

    await expect(service.notifyOpenedGalleries(now)).resolves.toEqual({ notified: 1, events: 2 });

    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ eventId: "e1" }), expect.any(String));
  });

  it("still fails the run when the galleries can't be read at all", async () => {
    prisma.event.findMany.mockRejectedValue(new Error("db down"));

    await expect(service.notifyOpenedGalleries(now)).rejects.toThrow("db down");
  });

  it("skips a gallery whose close time passed before the pass ran", async () => {
    prisma.event.findMany.mockResolvedValue([
      // A one-day gallery that opened 23 hours ago and reached its close time an hour ago.
      {
        ...opened("closed"),
        galleryOpensAt: new Date("2026-11-07T13:00:00.000Z"),
        galleryClosesAt: new Date("2026-11-08T11:00:00.000Z"),
      },
      { ...opened("e1"), galleryClosesAt: new Date("2026-11-15T11:30:00.000Z") },
    ]);

    const result = await service.notifyOpenedGalleries(now);

    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(expect.anything(), NotificationType.GALLERY_OPENED, ["u1"], {
      eventId: "e1",
      until: "2026-11-15T11:30:00.000Z",
    });
    expect(result).toEqual({ notified: 1, events: 1 });
  });

  it("waits for each member's own morning, and takes the event's clock for a member whose zone is unknown", async () => {
    // Noon at the event, 04:00 in Vancouver.
    prisma.eventAccess.findMany.mockResolvedValue([
      member("asleep", "America/Vancouver"),
      member("awake", "America/Halifax"),
      member("unknown"),
    ]);
    // The event's day began at 20:00 the evening before in Halifax, so 09:00 there comes an hour later.
    const halifaxMorning = new Date("2026-11-08T13:00:00.000Z");

    await service.notifyOpenedGalleries(now);
    await service.notifyOpenedGalleries(halifaxMorning);

    expect(notifications.notify.mock.calls.map(([, , userIds]) => userIds as string[])).toEqual([
      ["unknown"],
      ["awake", "unknown"],
    ]);
  });

  it("opens no transaction while everybody on the roll is still asleep", async () => {
    prisma.eventAccess.findMany.mockResolvedValue([member("asleep", "America/Vancouver")]);

    await expect(service.notifyOpenedGalleries(now)).resolves.toEqual({ notified: 0, events: 1 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.kick).not.toHaveBeenCalled();
  });

  describe("kick, after an event was moved to today", () => {
    const settled = () => new Promise((resolve) => setImmediate(resolve));

    // `kick` takes the time from the clock, and at night it would rightly send nothing.
    beforeEach(() => jest.useFakeTimers({ now, doNotFake: ["setImmediate"] }));
    afterEach(() => jest.useRealTimers());

    it("announces that gallery without waiting for the next pass, and reads no other", async () => {
      service.kick("e1");
      await settled();

      const [query] = prisma.event.findMany.mock.calls[0] as [{ where: unknown }];
      expect(query.where).toMatchObject({ id: "e1", galleryClosedAt: null, suspendedAt: null, underReviewAt: null });
      expect(notifications.kick).toHaveBeenCalledTimes(1);
    });

    it("is finished before a stopping API closes the database", async () => {
      service.kick("e1");
      await backgroundWorkDone();

      expect(notifications.notify).toHaveBeenCalledTimes(1);
    });

    it("logs a failure instead of throwing: the next pass finds the gallery again", async () => {
      const failure = new Error("db down");
      prisma.event.findMany.mockRejectedValue(failure);

      expect(() => service.kick("e1")).not.toThrow();
      await settled();

      expect(logger.error).toHaveBeenCalledWith(
        { err: failure, event: "event.gallery_open_notify.failed", eventId: "e1" },
        expect.any(String),
      );
    });
  });
});
