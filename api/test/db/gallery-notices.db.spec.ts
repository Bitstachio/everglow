/**
 * When the pushes about a gallery's schedule go out, against a real Postgres:
 * the two gallery jobs run pass by pass over an event's whole life, as their
 * crons would, and the test reads which pass queued what for whom. Runs in CI;
 * opt-in locally like the other suites here.
 *
 * The jobs look at every event in the database, so assertions only look at
 * this suite's rows.
 */
import { randomUUID } from "crypto";
import { DateTime } from "luxon";
import { AccessLevel, DevicePlatform, NotificationStatus, NotificationType } from "generated/prisma/client";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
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
    // A phone that doesn't say where it is: they are taken to be where the event is.
    await phoneIn(userId, null, "2025-12-01T12:00:00.000Z");
    return userId;
  };

  /** Signs a person's phone in, or has it tell the API where it is now. */
  const phoneIn = async (
    userId: string,
    timezone: string | null,
    lastSeenAt: string,
    phone = "phone",
  ): Promise<void> => {
    const token = `ExponentPushToken[${userId}-${phone}]`;
    const seen = { timezone, lastSeenAt: new Date(lastSeenAt) };
    await client.userDevice.upsert({
      where: { token },
      create: { userId, token, platform: DevicePlatform.IOS, ...seen },
      update: seen,
    });
  };

  interface Plan {
    date: string;
    days: number;
    timezone?: string;
    /** When the event was created, or last moved, on its own clock. Long before its day by default. */
    scheduledAt?: string;
    hasPhoto?: boolean;
  }

  /** An event, with a photo unless told otherwise, and one member who joined long before it opened. */
  const schedule = async ({
    date,
    days,
    timezone = TORONTO,
    scheduledAt = "2026-01-01T12:00",
    hasPhoto = true,
  }: Plan) => {
    const eventId = await createEvent(client, {
      date: new Date(`${date}T00:00:00.000Z`),
      timezone,
      galleryWindowDays: days,
      ...gallerySchedule(date, timezone, days, at(scheduledAt, timezone)),
    });
    eventIds.push(eventId);
    const memberId = await join(eventId, new Date("2025-12-01T12:00:00.000Z"));
    if (hasPhoto) await createPhoto(client, eventId, memberId);
    return { eventId, memberId };
  };

  /** Which pass queued each notification, by its id. */
  const queuedAt = new Map<string, Date>();

  /** What the sender would do with everything queued: every phone gets it. */
  const deliver = async (sentAt: Date): Promise<void> => {
    const where = { status: NotificationStatus.PENDING, user: { providerSub: { startsWith: SUB_PREFIX } } };
    const queued = await client.notification.findMany({ where, select: { id: true } });
    await client.notificationDelivery.createMany({
      data: queued.map(({ id }) => ({ notificationId: id, deviceId: randomUUID(), status: "DELIVERED" as const })),
    });
    await client.notification.updateMany({
      where: { id: { in: queued.map(({ id }) => id) } },
      data: { status: NotificationStatus.SENT, sentAt },
    });
  };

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
      await deliver(now);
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
    [1, "2026-07-02", ["2026-07-01 09:00 today"]],
    [2, "2026-07-03", ["2026-07-01 09:00 1d", "2026-07-02 18:00 today"]],
    [3, "2026-07-04", ["2026-07-01 09:00 opened", "2026-07-02 09:00 1d", "2026-07-03 18:00 today"]],
    [7, "2026-07-08", ["2026-07-01 09:00 opened", "2026-07-06 09:00 1d", "2026-07-07 18:00 today"]],
    [
      14,
      "2026-07-15",
      ["2026-07-01 09:00 opened", "2026-07-07 09:00 7d", "2026-07-13 09:00 1d", "2026-07-14 18:00 today"],
    ],
    [
      30,
      "2026-07-31",
      ["2026-07-01 09:00 opened", "2026-07-23 09:00 7d", "2026-07-29 09:00 1d", "2026-07-30 18:00 today"],
    ],
  ])("sends a %i-day event's pushes at 09:00, and once more on its last evening", async (days, over, expected) => {
    const { memberId } = await schedule({ date: "2026-07-01", days });

    await runJobs("2026-07-01T00:00", `${over}T12:00`);

    expect(await sentTo(memberId)).toEqual(expected);
  });

  it.each<[string, string, string, string, string[]]>([
    [
      "half an hour off UTC",
      "America/St_Johns",
      "2026-07-01",
      "2026-07-04",
      ["2026-07-01 09:00", "2026-07-02 09:00", "2026-07-03 18:00"],
    ],
    [
      "far west",
      "America/Vancouver",
      "2026-07-01",
      "2026-07-04",
      ["2026-07-01 09:00", "2026-07-02 09:00", "2026-07-03 18:00"],
    ],
    [
      "clocks forward on day 1",
      TORONTO,
      "2026-03-08",
      "2026-03-11",
      ["2026-03-08 09:00", "2026-03-09 09:00", "2026-03-10 18:00"],
    ],
    [
      "clocks forward on day 3",
      TORONTO,
      "2026-03-06",
      "2026-03-09",
      ["2026-03-06 09:00", "2026-03-07 09:00", "2026-03-08 18:00"],
    ],
    [
      "clocks back on day 1",
      TORONTO,
      "2026-11-01",
      "2026-11-04",
      ["2026-11-01 09:00", "2026-11-02 09:00", "2026-11-03 18:00"],
    ],
    [
      "clocks back on day 3",
      TORONTO,
      "2026-10-30",
      "2026-11-02",
      ["2026-10-30 09:00", "2026-10-31 09:00", "2026-11-01 18:00"],
    ],
  ])("keeps to the event's clock: %s", async (_, timezone, date, over, [opened, closing, lastDay]) => {
    const { memberId } = await schedule({ date, days: 3, timezone });

    await runJobs(`${date}T00:00`, `${over}T00:00`, timezone);

    expect(await sentTo(memberId, timezone)).toEqual([`${opened} opened`, `${closing} 1d`, `${lastDay} today`]);
  });

  it.each<[string, number, string, string]>([
    ["before 09:00", 3, "2026-07-01T02:10", "2026-07-01 09:00 opened"],
    ["in the afternoon", 3, "2026-07-01T14:10", "2026-07-01 14:15 opened"],
    ["late in the evening", 3, "2026-07-01T22:10", "2026-07-02 09:00 opened"],
    ["late in the evening of its only day", 1, "2026-07-01T22:10", "2026-07-01 22:15 opened"],
  ])("announces an event moved to today %s", async (_, days, scheduledAt, expected) => {
    const { memberId } = await schedule({ date: "2026-07-01", days, scheduledAt, hasPhoto: false });

    await runJobs("2026-07-01T00:00", "2026-07-03T12:00");

    expect(await sentTo(memberId)).toContain(expected);
    expect((await sentTo(memberId)).filter((line) => line.endsWith("opened"))).toHaveLength(1);
  });

  it("tells the others about an event moved to today, and never the organizer who moved it", async () => {
    // Noon at the event, so nobody waits for their morning.
    const offset = new Date().getUTCHours() - 12;
    const timezone = `Etc/GMT${offset < 0 ? "" : "+"}${offset}`;
    const today = DateTime.now().setZone(timezone);
    const { eventId, memberId } = await schedule({ date: today.plus({ days: 2 }).toISODate()!, days: 3, timezone });
    const hostId = await join(eventId, new Date("2025-12-01T12:00:00.000Z"));
    await client.eventAccess.updateMany({
      where: { eventId, userId: hostId },
      data: { accessLevel: AccessLevel.ORGANIZER },
    });

    // As EventsService.update does it.
    await client.$transaction(async (tx) => {
      await tx.event.update({ where: { id: eventId }, data: gallerySchedule(today.toISODate()!, timezone, 3) });
      await openings.leaveOut(tx, eventId, hostId);
    });
    openings.kick(eventId);
    await backgroundWorkDone();
    // A later pass doesn't make up for it either.
    await openings.notifyOpenedGalleries();

    const rows = await client.notification.findMany({
      where: { userId: { in: [memberId, hostId] } },
      select: { userId: true, type: true, status: true, lastError: true },
    });
    const type = NotificationType.GALLERY_OPENED;
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({ userId: memberId, type, status: "PENDING", lastError: null });
    expect(rows).toContainEqual({ userId: hostId, type, status: "SKIPPED", lastError: "own_change" });
  });

  it("follows an upcoming event that is moved to a later day", async () => {
    const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 3 });
    await runJobs("2026-06-30T00:00", "2026-06-30T23:00");
    await client.event.update({
      where: { id: eventId },
      data: gallerySchedule("2026-07-04", TORONTO, 3, at("2026-06-30T23:00")),
    });

    await runJobs("2026-06-30T23:00", "2026-07-08T00:00");

    expect(await sentTo(memberId)).toEqual([
      "2026-07-04 09:00 opened",
      "2026-07-05 09:00 1d",
      "2026-07-06 18:00 today",
    ]);
  });

  it("tells people who join an open event only when it closes, and those who join on its last day once", async () => {
    const { eventId } = await schedule({ date: "2026-07-01", days: 3 });
    const beforeNine = await join(eventId, at("2026-07-01T07:00"));
    await runJobs("2026-07-01T00:00", "2026-07-02T15:05");
    const dayBefore = await join(eventId, at("2026-07-02T15:05"));
    await runJobs("2026-07-02T15:15", "2026-07-02T22:05");
    const overnight = await join(eventId, at("2026-07-02T22:05"));
    await runJobs("2026-07-02T22:15", "2026-07-03T22:05");
    const lastHours = await join(eventId, at("2026-07-03T22:05"));
    await runJobs("2026-07-03T22:15", "2026-07-04T12:00");

    expect(await sentTo(beforeNine)).toEqual(["2026-07-02 09:00 1d", "2026-07-03 18:00 today"]);
    expect(await sentTo(dayBefore)).toEqual(["2026-07-02 15:15 1d", "2026-07-03 18:00 today"]);
    expect(await sentTo(overnight)).toEqual(["2026-07-03 09:00 today"]);
    expect(await sentTo(lastHours)).toEqual(["2026-07-03 22:15 today"]);
  });

  it("sends nothing again to people the pushes already reached", async () => {
    const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 1 });
    const stored = [`gallery_opened:${eventId}:${memberId}`, `gallery_closing:today:${eventId}:${memberId}`];
    await client.notification.createMany({
      data: stored.map((dedupeKey) => ({
        userId: memberId,
        type: dedupeKey.startsWith("gallery_opened")
          ? NotificationType.GALLERY_OPENED
          : NotificationType.GALLERY_CLOSING,
        data: { eventId, window: "today" },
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

  describe("for people who are somewhere else", () => {
    const before = new Date("2025-12-01T12:00:00.000Z");
    const VANCOUVER = "America/Vancouver";
    const HALIFAX = "America/Halifax";

    it.each<[string, string, string]>([
      ["Vancouver in summer", VANCOUVER, "2026-07-01"],
      ["Halifax in summer", HALIFAX, "2026-07-01"],
      ["Newfoundland in summer", "America/St_Johns", "2026-07-01"],
      ["Toronto over the spring clock change", TORONTO, "2026-03-07"],
      ["Newfoundland over the autumn clock change", "America/St_Johns", "2026-10-31"],
    ])(
      "an event in %s reaches everyone at 09:00 where they are, and by 18:00 on its last day",
      async (_, timezone, date) => {
        const { eventId } = await schedule({ date, days: 3, timezone });
        const zones = [
          "Pacific/Honolulu",
          VANCOUVER,
          "America/Edmonton",
          "America/Regina",
          TORONTO,
          HALIFAX,
          "America/St_Johns",
        ];
        const guests = await Promise.all(
          zones.map(async (zone) => {
            const userId = await join(eventId, before);
            await phoneIn(userId, zone, "2026-01-01T12:00:00.000Z");
            return { userId, zone };
          }),
        );

        const start = DateTime.fromISO(date);
        await runJobs(`${date}T00:00`, `${start.plus({ days: 3 }).toISODate()}T00:00`, timezone);

        const lastDay = start.plus({ days: 2 }).toISODate();
        for (const { userId, zone } of guests) {
          // Six hours before it closes is 18:00 at the event, which comes first for anyone further west.
          const lastEvening = DateTime.min(
            ...[zone, timezone].map((clock) => DateTime.fromISO(`${lastDay}T18:00`, { zone: clock })),
          );
          expect([zone, await sentTo(userId, zone)]).toEqual([
            zone,
            [
              `${date} 09:00 opened`,
              `${start.plus({ days: 1 }).toISODate()} 09:00 1d`,
              `${lastEvening!.setZone(zone).toFormat("yyyy-MM-dd HH:mm")} today`,
            ],
          ]);
        }
      },
    );

    it("follows a guest who travels during the event", async () => {
      const { eventId } = await schedule({ date: "2026-07-01", days: 3, timezone: VANCOUVER });
      const guest = await join(eventId, before);
      await phoneIn(guest, HALIFAX, "2026-06-30T12:00:00.000Z");
      await runJobs("2026-07-01T00:00", "2026-07-01T20:00", VANCOUVER);
      await phoneIn(guest, VANCOUVER, "2026-07-02T03:00:00.000Z");
      await runJobs("2026-07-01T20:00", "2026-07-04T00:00", VANCOUVER);

      expect(await sentTo(guest, VANCOUVER)).toEqual([
        "2026-07-01 05:00 opened",
        "2026-07-02 09:00 1d",
        "2026-07-03 18:00 today",
      ]);
    });

    it("sends nothing twice to a guest who flies west between two mornings", async () => {
      const { eventId } = await schedule({ date: "2026-07-01", days: 7, timezone: HALIFAX });
      const guest = await join(eventId, before);
      await phoneIn(guest, HALIFAX, "2026-06-30T12:00:00.000Z");
      await runJobs("2026-07-01T00:00", "2026-07-01T10:00", HALIFAX);
      await phoneIn(guest, VANCOUVER, "2026-07-01T13:30:00.000Z");
      await runJobs("2026-07-01T10:00", "2026-07-03T00:00", HALIFAX);

      expect(await sentTo(guest, HALIFAX)).toEqual(["2026-07-01 09:00 opened"]);
    });

    it("goes by the phone used last, and by the event where no phone told its zone", async () => {
      const { eventId } = await schedule({ date: "2026-07-01", days: 1 });
      const twoPhones = await join(eventId, before);
      await phoneIn(twoPhones, VANCOUVER, "2026-06-01T12:00:00.000Z", "old");
      await phoneIn(twoPhones, HALIFAX, "2026-06-30T12:00:00.000Z", "new");
      const oldApp = await join(eventId, before);
      await phoneIn(oldApp, null, "2026-06-30T12:00:00.000Z");

      await runJobs("2026-07-01T00:00", "2026-07-02T00:00");

      expect(await sentTo(twoPhones, HALIFAX)).toEqual(["2026-07-01 09:00 today"]);
      expect(await sentTo(oldApp)).toEqual(["2026-07-01 09:00 today"]);
    });

    it("wakes nobody in Halifax for the last hours of a Vancouver event", async () => {
      const { eventId } = await schedule({ date: "2026-07-01", days: 3, timezone: VANCOUVER });
      await runJobs("2026-07-01T00:00", "2026-07-03T20:05", VANCOUVER);
      // Just past midnight on their own clock.
      const guest = await join(eventId, at("2026-07-03T20:05", VANCOUVER));
      await phoneIn(guest, HALIFAX, "2026-07-04T03:05:00.000Z");
      await runJobs("2026-07-03T20:15", "2026-07-04T12:00", VANCOUVER);

      expect(await sentTo(guest, HALIFAX)).toEqual([]);
    });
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
      today: at("2026-07-14T23:59:59.999").toISOString(),
    });
  });

  it("says that a one-day event is open while it has no photos, and that it closes once it has one", async () => {
    const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 1, hasPhoto: false });
    await runJobs("2026-07-01T00:00", "2026-07-01T10:05");
    await createPhoto(client, eventId, memberId);
    await runJobs("2026-07-01T10:15", "2026-07-02T12:00");

    expect(await sentTo(memberId)).toEqual(["2026-07-01 09:00 opened", "2026-07-01 10:15 today"]);
  });

  describe("on the last day", () => {
    /** A three-day event whose "closes tomorrow" went out at 09:00 on 2 July, or ended as `outcome` says. */
    const remindedYesterday = async (outcome?: (eventId: string) => Promise<unknown>) => {
      const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 3 });
      await runJobs("2026-07-02T09:00", "2026-07-02T09:05");
      await outcome?.(eventId);
      return { eventId, memberId };
    };
    const today = async (userId: string) => (await sentTo(userId)).filter((line) => line.endsWith("today"));
    const ofEvent = (eventId: string) => ({ data: { path: ["eventId"], equals: eventId } });

    it.each<[string, (eventId: string) => Promise<unknown>]>([
      [
        "was given up",
        (eventId) =>
          client.notification.updateMany({
            where: ofEvent(eventId),
            data: { status: NotificationStatus.FAILED, sentAt: null },
          }),
      ],
      [
        "was refused by every phone",
        (eventId) =>
          client.notificationDelivery.updateMany({
            where: { notification: ofEvent(eventId) },
            data: { status: "FAILED" },
          }),
      ],
    ])("tells people in the morning when the reminder the day before %s, and not again", async (_, outcome) => {
      const { memberId } = await remindedYesterday(outcome);

      await runJobs("2026-07-03T00:00", "2026-07-04T12:00");

      expect(await today(memberId)).toEqual(["2026-07-03 09:00 today"]);
    });

    it("stays silent after 21:00 for people who already knew", async () => {
      const { memberId } = await remindedYesterday();

      await runJobs("2026-07-03T21:00", "2026-07-04T12:00");

      expect(await today(memberId)).toEqual([]);
    });

    it("leaves out someone who came back that day", async () => {
      const { eventId, memberId } = await remindedYesterday();
      await client.eventAccess.update({
        where: { userId_eventId: { userId: memberId, eventId } },
        data: { createdAt: at("2026-07-03T08:00") },
      });

      await runJobs("2026-07-03T00:00", "2026-07-04T12:00");

      expect(await today(memberId)).toEqual([]);
    });

    it("reminds someone far east on the morning of the last day, as it closes before their evening", async () => {
      const { eventId } = await schedule({ date: "2026-07-01", days: 3 });
      const guest = await join(eventId, new Date("2025-12-01T12:00:00.000Z"));
      await phoneIn(guest, "Australia/Sydney", "2026-06-30T12:00:00.000Z");

      await runJobs("2026-07-01T00:00", "2026-07-04T12:00");

      // The event's last day is from 14:00 on 3 July until 14:00 on 4 July in Sydney.
      expect(await sentTo(guest, "Australia/Sydney")).toEqual([
        "2026-07-02 09:00 opened",
        "2026-07-03 09:00 1d",
        "2026-07-04 09:00 today",
      ]);
    });

    it.each([
      ["at 14:00", "2026-07-01T14:00", ["2026-07-01 14:00 1d", "2026-07-02 18:00 today"]],
      ["at 21:30", "2026-07-01T21:30", ["2026-07-02 09:00 today"]],
    ])("reminds the others of an event an organizer ended %s the day before", async (_, endedAt, expected) => {
      const { eventId, memberId } = await schedule({ date: "2026-07-01", days: 7 });
      const hostId = await join(eventId, new Date("2025-12-01T12:00:00.000Z"));
      await client.event.update({
        where: { id: eventId },
        data: {
          deactivatedAt: at(endedAt),
          deactivatedById: hostId,
          galleryClosesAt: at("2026-07-02T23:59:59.999"),
        },
      });

      await runJobs(endedAt, "2026-07-03T12:00");

      expect(await sentTo(memberId)).toEqual(expected);
      expect(await sentTo(hostId)).toEqual([]);
    });
  });
});
