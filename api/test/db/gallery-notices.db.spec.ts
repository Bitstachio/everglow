/**
 * When the pushes about a gallery's schedule go out, against a real Postgres:
 * the two gallery jobs run pass by pass over an event's whole life, as their
 * crons would, and the test reads which pass queued what for whom. Runs in CI;
 * opt-in locally like the other suites here.
 *
 * The jobs look at every event in the database, so assertions only look at
 * this suite's rows.
 */
import { DateTime } from "luxon";
import { AccessLevel, NotificationType } from "generated/prisma/client";
import { GalleryOpenNotifyService } from "src/events/gallery-open-notify.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { gallerySchedule } from "src/plans/plans.constants";
import { cleanUp, createEvent, createPhoto, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|gallery-notices|";
const TORONTO = "America/Toronto";

const describeDb = describeDbSuite("gallery notices");

describeDb("gallery notices against Postgres", () => {
  const client = newClient();
  const eventIds: string[] = [];
  const notifications = new NotificationsService(
    client as never,
    new NotificationPreferencesService(),
    { kick: jest.fn() } as never,
    { get: () => undefined } as never,
  );
  const openings = new GalleryOpenNotifyService(client as never, notifications, quietLogger() as never);
  const reminders = new GalleryClosingReminderService(client as never, notifications, quietLogger() as never);

  beforeAll(() => client.$connect());
  afterEach(() => cleanUp(client, eventIds.splice(0), SUB_PREFIX));
  afterAll(() => client.$disconnect());

  const at = (local: string, timezone = TORONTO): Date => DateTime.fromISO(local, { zone: timezone }).toJSDate();

  const join = async (eventId: string, createdAt: Date): Promise<string> => {
    const userId = await createUser(client, SUB_PREFIX);
    await client.eventAccess.create({ data: { eventId, userId, accessLevel: AccessLevel.PARTICIPANT, createdAt } });
    return userId;
  };

  interface Plan {
    date: string;
    days: number;
    timezone?: string;
    /** When the event was created, or last moved, on its own clock. Long before its day by default. */
    scheduledAt?: string;
  }

  /** An event with a photo and one member who joined long before it opened. */
  const schedule = async ({ date, days, timezone = TORONTO, scheduledAt = "2026-01-01T12:00" }: Plan) => {
    const eventId = await createEvent(client, {
      date: new Date(`${date}T00:00:00.000Z`),
      timezone,
      galleryWindowDays: days,
      ...gallerySchedule(date, timezone, days, at(scheduledAt, timezone)),
    });
    eventIds.push(eventId);
    const memberId = await join(eventId, new Date("2025-12-01T12:00:00.000Z"));
    await createPhoto(client, eventId, memberId);
    return { eventId, memberId };
  };

  /** Which pass queued each notification, by its id. */
  const queuedAt = new Map<string, Date>();

  /** Runs both jobs every 15 minutes from `from` until `to`, both on the event's clock. */
  const runJobs = async (from: string, to: string, timezone = TORONTO): Promise<void> => {
    const end = at(to, timezone).getTime();
    for (let time = at(from, timezone).getTime(); time < end; time += 15 * 60_000) {
      const now = new Date(time);
      const { notified } = await openings.notifyOpenedGalleries(now);
      const { reminded1d, reminded7d } = await reminders.remindClosingGalleries(now);
      if (notified + reminded1d + reminded7d === 0) continue;
      for (const { id } of await client.notification.findMany({ select: { id: true } })) {
        if (!queuedAt.has(id)) queuedAt.set(id, now);
      }
    }
  };

  /** What a person was sent, as "when on the event's clock: which". */
  const sentTo = async (userId: string, timezone = TORONTO): Promise<string[]> => {
    const rows = await client.notification.findMany({ where: { userId } });
    return rows
      .map(({ id, type, data }) => {
        const when = DateTime.fromJSDate(queuedAt.get(id) as Date, { zone: timezone }).toFormat("yyyy-MM-dd HH:mm");
        return `${when} ${type === NotificationType.GALLERY_OPENED ? "opened" : (data as { window: string }).window}`;
      })
      .sort();
  };

  it.each<[number, string, string[]]>([
    [1, "2026-07-02", ["2026-07-01 09:00 opened", "2026-07-01 09:00 today"]],
    [3, "2026-07-04", ["2026-07-01 09:00 opened", "2026-07-02 09:00 1d"]],
    [7, "2026-07-08", ["2026-07-01 09:00 opened", "2026-07-06 09:00 1d"]],
    [14, "2026-07-15", ["2026-07-01 09:00 opened", "2026-07-07 09:00 7d", "2026-07-13 09:00 1d"]],
    [30, "2026-07-31", ["2026-07-01 09:00 opened", "2026-07-23 09:00 7d", "2026-07-29 09:00 1d"]],
  ])("sends a %i-day event's pushes at 09:00", async (days, over, expected) => {
    const { memberId } = await schedule({ date: "2026-07-01", days });

    await runJobs("2026-07-01T00:00", `${over}T12:00`);

    expect(await sentTo(memberId)).toEqual(expected);
  });

  it.each<[string, string, string, string, string[]]>([
    ["half an hour off UTC", "America/St_Johns", "2026-07-01", "2026-07-04", ["2026-07-01 09:00", "2026-07-02 09:00"]],
    ["far west", "America/Vancouver", "2026-07-01", "2026-07-04", ["2026-07-01 09:00", "2026-07-02 09:00"]],
    ["clocks forward on day 1", TORONTO, "2026-03-08", "2026-03-11", ["2026-03-08 09:00", "2026-03-09 09:00"]],
    ["clocks forward on day 3", TORONTO, "2026-03-06", "2026-03-09", ["2026-03-06 09:00", "2026-03-07 09:00"]],
    ["clocks back on day 1", TORONTO, "2026-11-01", "2026-11-04", ["2026-11-01 09:00", "2026-11-02 09:00"]],
    ["clocks back on day 3", TORONTO, "2026-10-30", "2026-11-02", ["2026-10-30 09:00", "2026-10-31 09:00"]],
  ])("keeps to 09:00 on the event's clock: %s", async (_, timezone, date, over, [opened, closing]) => {
    const { memberId } = await schedule({ date, days: 3, timezone });

    await runJobs(`${date}T00:00`, `${over}T00:00`, timezone);

    expect(await sentTo(memberId, timezone)).toEqual([`${opened} opened`, `${closing} 1d`]);
  });

  it.each<[string, number, string, string]>([
    ["before 09:00", 3, "2026-07-01T02:10", "2026-07-01 09:00 opened"],
    ["in the afternoon", 3, "2026-07-01T14:10", "2026-07-01 14:15 opened"],
    ["late in the evening", 3, "2026-07-01T22:10", "2026-07-02 09:00 opened"],
    ["late in the evening of its only day", 1, "2026-07-01T22:10", "2026-07-01 22:15 opened"],
  ])("announces an event moved to today %s", async (_, days, scheduledAt, expected) => {
    const { memberId } = await schedule({ date: "2026-07-01", days, scheduledAt });

    await runJobs("2026-07-01T00:00", "2026-07-03T12:00");

    expect(await sentTo(memberId)).toContain(expected);
    expect((await sentTo(memberId)).filter((line) => line.endsWith("opened"))).toHaveLength(1);
  });

  it("follows an upcoming event that is moved to a later day", async () => {
    const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 3 });
    await runJobs("2026-06-30T00:00", "2026-06-30T23:00");
    await client.event.update({
      where: { id: eventId },
      data: gallerySchedule("2026-07-04", TORONTO, 3, at("2026-06-30T23:00")),
    });

    await runJobs("2026-06-30T23:00", "2026-07-08T00:00");

    expect(await sentTo(memberId)).toEqual(["2026-07-04 09:00 opened", "2026-07-05 09:00 1d"]);
  });

  it("tells people who join an open event only when it closes, once each", async () => {
    const { eventId } = await schedule({ date: "2026-07-01", days: 3 });
    const beforeNine = await join(eventId, at("2026-07-01T07:00"));
    await runJobs("2026-07-01T00:00", "2026-07-02T15:05");
    const dayBefore = await join(eventId, at("2026-07-02T15:05"));
    await runJobs("2026-07-02T15:15", "2026-07-02T22:05");
    const overnight = await join(eventId, at("2026-07-02T22:05"));
    await runJobs("2026-07-02T22:15", "2026-07-03T22:05");
    const lastHours = await join(eventId, at("2026-07-03T22:05"));
    await runJobs("2026-07-03T22:15", "2026-07-04T12:00");

    expect(await sentTo(beforeNine)).toEqual(["2026-07-02 09:00 1d"]);
    expect(await sentTo(dayBefore)).toEqual(["2026-07-02 15:15 1d"]);
    expect(await sentTo(overnight)).toEqual(["2026-07-03 09:00 today"]);
    expect(await sentTo(lastHours)).toEqual(["2026-07-03 22:15 today"]);
  });

  it("sends nothing again to people the midnight pushes already reached", async () => {
    const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 1 });
    const stored = [`gallery_opened:${eventId}:${memberId}`, `gallery_closing:1d:${eventId}:${memberId}`];
    await client.notification.createMany({
      data: stored.map((dedupeKey) => ({
        userId: memberId,
        type: dedupeKey.startsWith("gallery_opened")
          ? NotificationType.GALLERY_OPENED
          : NotificationType.GALLERY_CLOSING,
        data: { eventId, window: "1d" },
        dedupeKey,
      })),
    });

    await runJobs("2026-07-01T00:00", "2026-07-02T12:00");

    expect(await client.notification.count({ where: { userId: memberId } })).toBe(2);
  });

  it("still announces an opening when the jobs missed its whole first day", async () => {
    const { memberId } = await schedule({ date: "2026-07-01", days: 7 });

    await runJobs("2026-07-01T23:00", "2026-07-03T12:00");

    expect(await sentTo(memberId)).toEqual(["2026-07-02 09:00 opened"]);
  });

  it("stores when each push stops being true", async () => {
    const { memberId } = await schedule({ date: "2026-07-01", days: 14 });

    await runJobs("2026-07-01T00:00", "2026-07-15T12:00");

    const rows = await client.notification.findMany({ where: { userId: memberId } });
    const until = Object.fromEntries(
      rows.map(({ type, data }) => {
        const { window, until } = data as { window?: string; until: string };
        return [window ?? type, until];
      }),
    );
    expect(until).toEqual({
      GALLERY_OPENED: at("2026-07-14T23:59:59.999").toISOString(),
      "7d": at("2026-07-07T23:59:59.999").toISOString(),
      "1d": at("2026-07-13T23:59:59.999").toISOString(),
    });
  });
});
