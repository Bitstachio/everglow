/**
 * The message that others added photos to someone's event, against a real
 * Postgres and with the clock under the test's control. Runs in CI; opt-in
 * locally, see helpers.ts. The sender claims every due notification in the
 * database.
 */
import { randomUUID } from "crypto";
import { DateTime } from "luxon";
import {
  AccessLevel,
  DevicePlatform,
  NotificationType,
  PhotoStatus,
  Prisma,
  PrismaClient,
  ReportReason,
} from "generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { GalleryOpenNotifyService } from "src/events/gallery-open-notify.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { NewPhotosNotifyService } from "src/photos/new-photos-notify.service";
import { gallerySchedule } from "src/plans/plans.constants";
import {
  cleanUp,
  clientChangedMidRead,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|new-photos|";
const TORONTO = "America/Toronto";
/** Only the clock is fake: queries need real timers. */
const TIMERS = [
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "clearImmediate",
] as const;

interface Message {
  to: string;
  title: string;
  body: string;
}

type Notify = (
  tx: unknown,
  type: NotificationType,
  userIds: string[],
  data: { eventId: string },
  options: unknown,
) => Promise<number>;

describeDbSuite("new photos")("the new photos message, against Postgres", () => {
  const client = newClient();
  const eventIds: string[] = [];
  let received: (Message & { at: Date })[];

  const expo = {
    send: (messages: Message[]) =>
      Promise.resolve(
        messages.map((message) => {
          received.push({ ...message, at: new Date() });
          return { status: "ok", id: randomUUID() };
        }),
      ),
  };
  const config = {
    get: (key: string) => ({ "notifications.senderEnabled": true, "notifications.maxAttempts": 8 })[key],
  };
  const notifications = new NotificationsService(
    client as never,
    new NotificationPreferencesService(),
    { kick: jest.fn() } as never,
    config as never,
  );
  const sender = new NotificationSenderService(client as never, expo as never, config as never, quietLogger() as never);

  const openings = new GalleryOpenNotifyService(client as never, notifications, quietLogger() as never);
  const reminders = new GalleryClosingReminderService(client as never, notifications, quietLogger() as never);
  const settings: Record<string, unknown> = {};
  const jobOn = (prisma: unknown, logger = quietLogger()) =>
    new NewPhotosNotifyService(
      prisma as never,
      new NotificationsService(
        prisma as never,
        new NotificationPreferencesService(),
        { kick } as never,
        config as never,
      ),
      { get: (key: string) => settings[key] } as never,
      logger as never,
    );
  const kick = jest.fn();
  let jobsRun: boolean;
  let senderRuns: boolean;

  /** Runs the jobs and then the sender every 15 minutes, from `from` until `to` in Toronto. */
  const run = async (from: string, to: string): Promise<void> => {
    const newPhotos = jobOn(client);
    for (let time = at(from).getTime(); time < at(to).getTime(); time += 15 * 60_000) {
      jest.setSystemTime(time);
      if (jobsRun) {
        await openings.notifyOpenedGalleries();
        await reminders.remindClosingGalleries();
        await newPhotos.notifyNewPhotos();
      }
      if (senderRuns) await sender.sendPending();
    }
  };

  /** What reached someone's phone and when, as "day hour:minute title". */
  const receivedBy = (userId: string, timezone = TORONTO): string[] =>
    received
      .filter(({ to }) => to.includes(userId))
      .map(({ title, at: when }) => `${DateTime.fromJSDate(when, { zone: timezone }).toFormat("dd HH:mm")} ${title}`);

  /** Only the message about photos. */
  const newsFor = (userId: string, timezone?: string): string[] =>
    receivedBy(userId, timezone).filter((line) => line.includes("photo"));

  const at = (local: string, timezone = TORONTO): Date => DateTime.fromISO(local, { zone: timezone }).toJSDate();

  /** An event in Toronto that began on 1 July, without photos. */
  const schedule = async (days = 7, date = "2026-07-01", timezone = TORONTO): Promise<string> => {
    const eventId = await createEvent(client, {
      date: new Date(`${date}T00:00:00.000Z`),
      timezone,
      galleryWindowDays: days,
      ...gallerySchedule(date, timezone, days, at("2026-01-01T12:00")),
    });
    eventIds.push(eventId);
    return eventId;
  };

  /** Someone who joined during the first day, so they weren't told that it opened. */
  const join = async (
    eventId: string,
    {
      access = AccessLevel.PARTICIPANT as AccessLevel,
      joinedAt = "2026-07-01T10:00",
      timezone = null as string | null,
    } = {},
  ): Promise<string> => {
    const userId = await createUser(client, SUB_PREFIX);
    await client.eventAccess.create({ data: { eventId, userId, accessLevel: access, createdAt: at(joinedAt) } });
    await client.userDevice.create({
      data: { userId, token: `ExponentPushToken[${userId}]`, platform: DevicePlatform.IOS, timezone },
    });
    return userId;
  };

  /** Photos a person added in the evening of 1 July, unless said otherwise. */
  const add = async (
    eventId: string,
    userId: string,
    {
      count = 1,
      when = "2026-07-01T22:00",
      ...overrides
    }: { count?: number; when?: string } & Partial<Prisma.PhotoUncheckedCreateInput> = {},
  ): Promise<string[]> => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(await createPhoto(client, eventId, userId, { createdAt: at(when), ...overrides }));
    }
    return ids;
  };

  const report = (eventId: string, photoId: string, reason: ReportReason, reporterId?: string) =>
    client.report.create({
      data: { eventId, eventTitle: "Db test", targetType: "PHOTO", photoId, reason, reporterId },
    });

  const queue = (eventId: string, userIds: string[]) =>
    client.$transaction((tx) =>
      notifications.notify(tx, NotificationType.NEW_PHOTOS, userIds, { eventId }, { againIfNeverSent: true }),
    );

  /** What reached someone's phone, as "title Body". */
  const readBy = (userId: string): string[] =>
    received.filter(({ to }) => to.includes(userId)).map(({ title, body }) => `${title}. ${body}`);

  const reasonFor = async (userId: string): Promise<string | null | undefined> =>
    (await client.notification.findFirst({ where: { userId } }))?.lastError;

  beforeAll(() => client.$connect());
  beforeEach(() => {
    jest.useFakeTimers({
      now: at("2026-07-02T12:00"),
      doNotFake: [...TIMERS, "nextTick", "hrtime", "performance", "queueMicrotask"],
    });
    received = [];
    jobsRun = true;
    senderRuns = true;
    kick.mockClear();
    for (const key of Object.keys(settings)) delete settings[key];
  });
  afterEach(async () => {
    jest.useRealTimers();
    await cleanUp(client, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => client.$disconnect());

  describe("as it is sent", () => {
    it("says how many photos the person sees, and asks by what they may do and did", async () => {
      const eventId = await schedule();
      const host = await join(eventId, { access: AccessLevel.ORGANIZER });
      const [guest, uploader] = [await join(eventId), await join(eventId)];
      const viewer = await join(eventId, { access: AccessLevel.VIEWER });
      await add(eventId, host, { count: 2 });
      await add(eventId, uploader, { count: 3 });
      // Not confirmed yet, so nobody sees it.
      await add(eventId, host, { status: PhotoStatus.PENDING });

      await queue(eventId, [host, guest, uploader, viewer]);
      await sender.sendPending();

      expect(readBy(guest)).toEqual(["An event has 5 photos. “Db test.” Add yours."]);
      expect(readBy(host)).toEqual(["An event has 5 photos. “Db test.” See what others added."]);
      expect(readBy(uploader)).toEqual(["An event has 5 photos. “Db test.” See what others added."]);
      expect(readBy(viewer)).toEqual(["An event has 5 photos. “Db test.” Have a look."]);
    });

    it("leaves out photos hidden since it was queued, and is not sent when that was all", async () => {
      const eventId = await schedule();
      const [guest, uploader] = [await join(eventId), await join(eventId)];
      const [first, second] = await add(eventId, uploader, { count: 2 });
      await queue(eventId, [guest]);
      await report(eventId, first, ReportReason.NUDITY_OR_SEXUAL);

      await sender.sendPending();
      expect(readBy(guest)).toEqual(["An event has 1 photo. “Db test.” Add yours."]);

      const late = await join(eventId);
      await queue(eventId, [late]);
      await report(eventId, second, ReportReason.NUDITY_OR_SEXUAL);
      await sender.sendPending();
      expect(readBy(late)).toEqual([]);
      expect(await reasonFor(late)).toBe("nothing_to_see");

      // Not lost for good: there is something to see the next day.
      await add(eventId, uploader, { when: "2026-07-02T18:00" });
      jest.setSystemTime(at("2026-07-03T12:00"));
      expect(await queue(eventId, [guest, late])).toBe(1);
      await sender.sendPending();
      expect(readBy(late)).toEqual(["An event has 1 photo. “Db test.” Add yours."]);
      expect(readBy(guest)).toHaveLength(1);
    });

    it.each([
      "their own",
      "of someone they blocked",
      "of someone who blocked them",
      "they reported",
      "from before they joined",
    ])("is not sent for photos %s", async (whose) => {
      const eventId = await schedule();
      const joinedAt = whose === "from before they joined" ? "2026-07-02T08:00" : undefined;
      const [guest, other] = [await join(eventId, { joinedAt }), await join(eventId)];
      const [photoId] = await add(eventId, whose === "their own" ? guest : other, { count: 2 });
      if (whose === "they reported") {
        await client.photo.deleteMany({ where: { eventId, id: { not: photoId } } });
        await report(eventId, photoId, ReportReason.OTHER, guest);
      }
      if (whose === "of someone they blocked") {
        await client.userBlock.create({ data: { blockerId: guest, blockedId: other } });
      }
      if (whose === "of someone who blocked them") {
        await client.userBlock.create({ data: { blockerId: other, blockedId: guest } });
      }
      await queue(eventId, [guest]);

      await sender.sendPending();

      expect(readBy(guest)).toEqual([]);
      expect(await reasonFor(guest)).toBe("nothing_to_see");
    });

    it("counts a photo whose uploader deleted their account as someone else's", async () => {
      const eventId = await schedule();
      const [guest, gone] = [await join(eventId), await join(eventId)];
      const [photoId] = await add(eventId, gone);
      await client.photo.update({ where: { id: photoId }, data: { addedById: null } });
      await queue(eventId, [guest]);

      await sender.sendPending();

      expect(readBy(guest)).toEqual(["An event has 1 photo. “Db test.” Add yours."]);
    });

    it("says all photos to someone who joined late, once others added one after that", async () => {
      const eventId = await schedule();
      const [guest, other] = [await join(eventId, { joinedAt: "2026-07-02T08:00" }), await join(eventId)];
      await add(eventId, other, { count: 4 });
      await add(eventId, other, { when: "2026-07-02T09:00" });
      await queue(eventId, [guest]);

      await sender.sendPending();

      expect(readBy(guest)).toEqual(["An event has 5 photos. “Db test.” Add yours."]);
    });

    it.each<[string, Prisma.EventUpdateInput]>([
      ["event_suspended", { suspendedAt: new Date() }],
      ["event_under_review", { underReviewAt: new Date() }],
      ["event_ended", { deactivatedAt: new Date() }],
      ["event_upcoming", { galleryOpensAt: new Date("2026-07-20T04:00:00Z") }],
      ["gallery_closed", { galleryClosedAt: new Date() }],
    ])("is not sent when the event changed since it was queued: %s", async (reason, change) => {
      const eventId = await schedule();
      const [guest, other] = [await join(eventId), await join(eventId)];
      await add(eventId, other);
      await queue(eventId, [guest]);
      await client.event.update({ where: { id: eventId }, data: change });

      await sender.sendPending();

      expect(readBy(guest)).toEqual([]);
      expect(await reasonFor(guest)).toBe(reason);
    });

    it("still goes out that evening after an outage, but not at night or the next day", async () => {
      const eventId = await schedule();
      const [guest, tooLate, other] = [await join(eventId), await join(eventId), await join(eventId)];
      await add(eventId, other);
      await queue(eventId, [guest]);
      jest.setSystemTime(at("2026-07-02T20:55"));
      await sender.sendPending();
      expect(readBy(guest)).toHaveLength(1);

      jest.setSystemTime(at("2026-07-02T13:45"));
      await queue(eventId, [tooLate]);
      jest.setSystemTime(at("2026-07-02T21:05"));
      await sender.sendPending();
      jest.setSystemTime(at("2026-07-03T09:00"));
      await sender.sendPending();

      expect(readBy(tooLate)).toEqual([]);
      expect(await reasonFor(tooLate)).toBe("expired");
    });
  });

  describe("when it goes out", () => {
    it("tells people once, at noon of the second day, between the opening and the closing messages", async () => {
      const eventId = await schedule(7);
      const [guest, other] = [await join(eventId, { joinedAt: "2026-06-01T12:00" }), await join(eventId)];
      await run("2026-07-01T00:00", "2026-07-01T22:00");
      await add(eventId, other, { count: 34 });

      await run("2026-07-01T22:00", "2026-07-02T14:15");
      await add(eventId, other, { when: "2026-07-03T20:00", count: 20 });
      await run("2026-07-02T14:15", "2026-07-08T12:00");

      expect(receivedBy(guest)).toEqual([
        "01 09:00 An event is open",
        "02 12:00 An event has 34 photos",
        "06 09:00 An event closes tomorrow",
        "07 18:00 An event closes today",
      ]);
      expect(newsFor(other)).toEqual([]);
    });

    it("makes 200 photos by one person one message each for the others, and none for them", async () => {
      const eventId = await schedule();
      const [first, second, uploader] = [await join(eventId), await join(eventId), await join(eventId)];
      await add(eventId, uploader, { count: 200 });

      await run("2026-07-02T11:00", "2026-07-03T15:00");

      expect(newsFor(first)).toEqual(["02 12:00 An event has 200 photos"]);
      expect(newsFor(second)).toEqual(["02 12:00 An event has 200 photos"]);
      expect(newsFor(uploader)).toEqual([]);
      expect(await client.notification.count({ where: { type: NotificationType.NEW_PHOTOS, userId: uploader } })).toBe(
        0,
      );
    });

    it("goes by the clock of the person, or the event's when their phone never told", async () => {
      const eventId = await schedule();
      const vancouver = await join(eventId, { timezone: "America/Vancouver" });
      const stJohns = await join(eventId, { timezone: "America/St_Johns" });
      const unknown = await join(eventId);
      await add(eventId, await join(eventId));

      await run("2026-07-02T00:00", "2026-07-03T00:00");

      expect(newsFor(vancouver, "America/Vancouver")).toEqual(["02 12:00 An event has 1 photo"]);
      expect(newsFor(stJohns, "America/St_Johns")).toEqual(["02 12:00 An event has 1 photo"]);
      expect(newsFor(unknown)).toEqual(["02 12:00 An event has 1 photo"]);
    });

    it.each([
      ["2026-03-07", "2026-03-08", "08"],
      ["2026-10-31", "2026-11-01", "01"],
    ])("keeps to noon on the day the clocks change, for an event from %s", async (date, changeDay, day) => {
      const eventId = await schedule(7, date);
      const guest = await join(eventId, { joinedAt: `${date}T10:00` });
      await add(eventId, await join(eventId, { joinedAt: `${date}T10:00` }), { when: `${date}T22:00` });

      await run(`${changeDay}T00:00`, `${changeDay}T23:45`);

      expect(newsFor(guest)).toEqual([`${day} 12:00 An event has 1 photo`]);
    });

    it.each<[string, number, string, string[]]>([
      ["never says it in an event of 3 days", 3, "2026-07-01T22:00", []],
      ["says it on the second of 4 days", 4, "2026-07-01T22:00", ["02 12:00"]],
      ["waits for the next noon after a photo added past two", 7, "2026-07-02T14:05", ["03 12:00"]],
      ["looks again every noon until there is a photo", 7, "2026-07-04T18:00", ["05 12:00"]],
      ["stops once the closing messages start", 7, "2026-07-05T18:00", []],
      ["waits a day when they hear that it closes in 7 days", 14, "2026-07-06T18:00", ["08 12:00"]],
    ])("%s", async (_, days, when, expected) => {
      const eventId = await schedule(days);
      const guest = await join(eventId);
      const uploader = await join(eventId);
      // The gallery is not empty: the 7-day reminder needs a photo. The guest's own doesn't count.
      await add(eventId, guest);

      await run("2026-07-01T12:00", DateTime.fromISO(when).startOf("hour").toFormat("yyyy-MM-dd'T'HH:mm"));
      await add(eventId, uploader, { when });
      await run(DateTime.fromISO(when).endOf("hour").plus(1).toFormat("yyyy-MM-dd'T'HH:mm"), "2026-07-10T12:00");

      expect(newsFor(guest)).toEqual(expected.map((moment) => `${moment} An event has 2 photos`));
      // Never two about one event on one day.
      const told = receivedBy(guest).map((line) => line.slice(0, 2));
      expect(new Set(told).size).toBe(told.length);
    });

    it("waits a day for someone who hears only on the second day that it opened", async () => {
      const eventId = await schedule(7);
      const guest = await join(eventId, { joinedAt: "2026-06-01T12:00" });
      // Midnight in Toronto is 09:30 in Kolkata, so their first 09:00 of the event's day is a day later.
      const farEast = await join(eventId, { timezone: "Asia/Kolkata", joinedAt: "2026-06-01T12:00" });
      await add(eventId, await join(eventId));

      await run("2026-06-30T23:00", "2026-07-05T00:00");

      expect(receivedBy(guest)).toEqual(["01 09:00 An event is open", "02 12:00 An event has 1 photo"]);
      expect(receivedBy(farEast, "Asia/Kolkata")).toEqual([
        "02 09:00 An event is open",
        "03 12:00 An event has 1 photo",
      ]);
    });

    // Nobody was told on the first day: the event was under review, or the server was down. In the first case the new
    // photos job finds the opening waiting; in the other two there is none yet, only one that is still due.
    it.each<[string, (tellOpened: () => Promise<unknown>) => Promise<unknown>]>([
      [
        "the opening job is first",
        async (tellOpened) => {
          await tellOpened();
          await jobOn(client).notifyNewPhotos();
        },
      ],
      [
        "the new photos job is first",
        async (tellOpened) => {
          await jobOn(client).notifyNewPhotos();
          await tellOpened();
        },
      ],
      [
        "both run at once, and the opening is saved after the new photos job looked for it",
        async (tellOpened) => {
          const slow = clientChangedMidRead(/^SELECT.* FROM "public"\."Notification"/s, tellOpened);
          await jobOn(slow).notifyNewPhotos();
          await slow.$disconnect();
        },
      ],
    ])("sends only the opening when that is due at the same pass: %s", async (_, runBoth) => {
      const eventId = await schedule(7);
      const early = await join(eventId, { joinedAt: "2026-06-01T12:00" });
      const during = await join(eventId);
      await add(eventId, await join(eventId));
      jest.setSystemTime(at("2026-07-02T12:15"));
      const tellOpened = jest.fn(() => openings.notifyOpenedGalleries());

      await runBoth(tellOpened);
      await sender.sendPending();
      await run("2026-07-02T12:30", "2026-07-05T00:00");

      expect(tellOpened).toHaveBeenCalledTimes(1);
      expect(receivedBy(early)).toEqual(["02 12:15 An event is open", "03 12:00 An event has 1 photo"]);
      // They came to an open event, so there is no opening to wait for.
      expect(receivedBy(during)).toEqual(["02 12:15 An event has 1 photo"]);
    });

    it("tells someone who joined late only about photos added since", async () => {
      const eventId = await schedule();
      const other = await join(eventId);
      const guest = await join(eventId, { joinedAt: "2026-07-02T10:00" });
      await add(eventId, other, { count: 3 });

      await run("2026-07-02T11:00", "2026-07-03T18:00");
      expect(newsFor(guest)).toEqual([]);

      await add(eventId, other, { when: "2026-07-03T18:00" });
      await run("2026-07-03T18:00", "2026-07-05T00:00");
      expect(newsFor(guest)).toEqual(["04 12:00 An event has 4 photos"]);
    });

    it.each<[string, Prisma.EventUpdateInput]>([
      ["ended early", { deactivatedAt: new Date("2026-07-02T00:00:00Z") }],
      ["under review", { underReviewAt: new Date("2026-07-02T00:00:00Z") }],
      ["suspended", { suspendedAt: new Date("2026-07-02T00:00:00Z") }],
      ["closed", { galleryClosedAt: new Date("2026-07-02T00:00:00Z") }],
      ["not open yet", { galleryOpensAt: new Date("2026-07-04T04:00:00Z") }],
      // The row that says they had theirs may be gone by now.
      [
        "older than notifications are kept",
        { galleryOpensAt: new Date("2026-04-01T04:00:00Z"), galleryClosesAt: null },
      ],
    ])("queues nothing for an event that is %s", async (_, change) => {
      const eventId = await schedule();
      const guest = await join(eventId);
      await add(eventId, await join(eventId));
      await client.event.update({ where: { id: eventId }, data: change });

      await jobOn(client).notifyNewPhotos();

      expect(await client.notification.count({ where: { userId: guest } })).toBe(0);
    });

    it("tells people in an event that never closes", async () => {
      const eventId = await schedule();
      const guest = await join(eventId);
      await add(eventId, await join(eventId));
      await client.event.update({ where: { id: eventId }, data: { galleryClosesAt: null, galleryWindowDays: null } });

      await run("2026-07-02T11:00", "2026-07-09T15:00");

      expect(newsFor(guest)).toEqual(["02 12:00 An event has 1 photo"]);
    });

    it("goes out at the hour that is set", async () => {
      settings["notifications.newPhotosHour"] = 17;
      const eventId = await schedule();
      const guest = await join(eventId);
      await add(eventId, await join(eventId));

      await run("2026-07-02T09:00", "2026-07-03T20:00");

      expect(newsFor(guest)).toEqual(["02 17:00 An event has 1 photo"]);
    });
  });

  describe("when something goes wrong", () => {
    const oneGuest = async () => {
      const eventId = await schedule();
      const guest = await join(eventId);
      await add(eventId, await join(eventId));
      return guest;
    };

    it("goes out the next noon when the server was down at noon, and once", async () => {
      const guest = await oneGuest();
      [jobsRun, senderRuns] = [false, false];
      await run("2026-07-02T11:00", "2026-07-02T15:00");
      [jobsRun, senderRuns] = [true, true];

      await run("2026-07-02T15:00", "2026-07-05T15:00");

      expect(newsFor(guest)).toEqual(["03 12:00 An event has 1 photo"]);
    });

    it("goes out at half past one when the server was back by then", async () => {
      const guest = await oneGuest();

      await run("2026-07-02T13:30", "2026-07-05T15:00");

      expect(newsFor(guest)).toEqual(["02 13:30 An event has 1 photo"]);
    });

    it.each([
      ["2026-07-02T16:00", "02 16:00"],
      ["2026-07-02T23:00", "03 12:00"],
    ])("queued at noon and not sent until %s, reaches them at %s", async (back, expected) => {
      const guest = await oneGuest();
      senderRuns = false;
      await run("2026-07-02T11:00", back);
      senderRuns = true;

      await run(back, "2026-07-05T15:00");

      expect(newsFor(guest)).toEqual([`${expected} An event has 1 photo`]);
    });

    it("reaches someone who allows notifications after noon, at the next pass", async () => {
      const guest = await oneGuest();
      const { token } = await client.userDevice.findFirstOrThrow({ where: { userId: guest } });
      await client.userDevice.deleteMany({ where: { userId: guest } });
      await run("2026-07-02T11:00", "2026-07-02T12:30");
      await client.userDevice.create({ data: { userId: guest, token, platform: DevicePlatform.IOS } });

      await run("2026-07-02T12:30", "2026-07-03T15:00");

      expect(newsFor(guest)).toEqual(["02 12:30 An event has 1 photo"]);
    });

    it("sends one message when two servers look and send at the same moment", async () => {
      const eventId = await schedule();
      const guests = await Promise.all(Array.from({ length: 8 }, () => join(eventId)));
      await add(eventId, await join(eventId));
      const second = newClient();

      const passes = await Promise.all([client, second].map((prisma) => jobOn(prisma).notifyNewPhotos()));
      await Promise.all(
        [client, second].map((prisma) =>
          new NotificationSenderService(
            prisma as never,
            expo as never,
            config as never,
            quietLogger() as never,
          ).sendPending(),
        ),
      );
      await second.$disconnect();

      expect(passes[0].notified + passes[1].notified).toBe(8);
      for (const guest of guests) expect(readBy(guest)).toEqual(["An event has 1 photo. “Db test.” Add yours."]);
    });

    it("goes on with the other events when one fails, and says which", async () => {
      const [broken, fine] = [await schedule(), await schedule()];
      const [lost, guest] = [await join(broken), await join(fine)];
      await add(broken, await join(broken));
      await add(fine, await join(fine));
      const logger = quietLogger();
      const job = jobOn(client, logger);
      const internals = job as unknown as { notifications: { notify: Notify } };
      const notify = internals.notifications.notify.bind(internals.notifications) as Notify;
      internals.notifications.notify = (tx, type, userIds, data, options) =>
        data.eventId === broken ? Promise.reject(new Error("db down")) : notify(tx, type, userIds, data, options);

      expect(await job.notifyNewPhotos()).toEqual({ notified: 1, events: 2 });

      expect(kick).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "event.new_photos_notify.failed", eventId: broken }),
        expect.any(String),
      );
      expect(await client.notification.count({ where: { userId: guest } })).toBe(1);
      expect(await client.notification.count({ where: { userId: lost } })).toBe(0);
    });
  });

  describe("what it asks of the database", () => {
    const counting = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DB_TEST_DATABASE_URL as string }),
      log: [{ emit: "event", level: "query" }],
    });
    let queries: string[];
    counting.$on("query", ({ query }) => queries.push(query));
    afterAll(() => counting.$disconnect());

    /** One pass: what it queued, how many queries it took, and the most values one of them had. */
    const pass = async (time: string, membersAtOnce?: number) => {
      queries = [];
      const { notified } = await jobOn(counting).notifyNewPhotos(at(time), membersAtOnce);
      const values = queries.map((query) => Math.max(0, ...[...query.matchAll(/\$(\d+)/g)].map(([, n]) => Number(n))));
      return { notified, queries: queries.length, values: Math.max(...values) };
    };

    /** An event with one uploader and `guests` others. */
    const eventWith = async (guests: number, photos = 1): Promise<string> => {
      const eventId = await schedule();
      await add(eventId, await join(eventId), { count: photos });
      for (let i = 0; i < guests; i++) await join(eventId);
      return eventId;
    };

    it("is as much for an event of 20 as for one of 2", async () => {
      const eventId = await eventWith(1);
      const forTwo = await pass("2026-07-02T12:00");
      await client.notification.deleteMany({ where: { type: NotificationType.NEW_PHOTOS } });
      for (let i = 0; i < 18; i++) await join(eventId);

      expect(await pass("2026-07-02T12:00")).toMatchObject({ notified: 19, queries: forTwo.queries });
    });

    it("never names more people at once than it may, and still tells everyone", async () => {
      for (let i = 0; i < 6; i++) await eventWith(3);

      const { notified, values } = await pass("2026-07-02T12:00", 8);

      expect(notified).toBe(18);
      // Two events of four in a group, with four keys each, and the fixed values of a query.
      expect(values).toBeLessThan(8 * 4 + 10);
      expect(await client.notification.count({ where: { type: NotificationType.NEW_PHOTOS } })).toBe(18);
    });

    it("takes an event that is more than a group on its own", async () => {
      await eventWith(1);
      await eventWith(5);
      await eventWith(1);

      expect(await pass("2026-07-02T12:00", 3)).toMatchObject({ notified: 7 });
    });

    it("is little again after the first pass of a noon, however many events there are", async () => {
      await eventWith(2);
      await pass("2026-07-02T12:00");
      const forOne = await pass("2026-07-02T12:15");
      // Nothing new for these: only their own photos.
      for (let i = 0; i < 3; i++) await eventWith(0);
      for (let i = 0; i < 3; i++) await eventWith(2);

      const first = await pass("2026-07-02T12:30");
      const second = await pass("2026-07-02T12:45");

      expect(first.notified).toBe(6);
      expect(second.notified).toBe(0);
      expect(second.queries).toBe(forOne.queries);
      expect(first.queries).toBeGreaterThan(second.queries);
    });

    it("is no more for people the message has reached than for people it is still waiting for", async () => {
      await eventWith(2);
      expect(await pass("2026-07-02T12:00")).toMatchObject({ notified: 2 });
      const whileWaiting = await pass("2026-07-02T12:15");

      await sender.sendPending();
      expect(received).toHaveLength(2);

      expect(await pass("2026-07-02T12:30")).toEqual(whileWaiting);
      expect(await pass("2026-07-03T12:00")).toEqual(whileWaiting);
    });

    it("is not repeated all noon for someone who can see none of the photos, but is the next day", async () => {
      const eventId = await schedule();
      const [guest, blocked] = [await join(eventId), await join(eventId)];
      await add(eventId, blocked);
      await client.userBlock.create({ data: { blockerId: guest, blockedId: blocked } });

      expect(await pass("2026-07-02T12:00")).toMatchObject({ notified: 1 });
      await sender.sendPending();
      expect(await reasonFor(guest)).toBe("nothing_to_see");
      jest.setSystemTime(at("2026-07-02T12:15"));
      expect(await pass("2026-07-02T12:15")).toMatchObject({ notified: 0 });
      jest.setSystemTime(at("2026-07-03T12:00"));
      expect(await pass("2026-07-03T12:00")).toMatchObject({ notified: 1 });
    });

    it("is hardly anything when it is noon for nobody", async () => {
      for (let i = 0; i < 3; i++) await eventWith(2);

      // The events, their members, and those people and their phones.
      expect((await pass("2026-07-02T16:00")).queries).toBeLessThanOrEqual(5);
    });
  });
});
