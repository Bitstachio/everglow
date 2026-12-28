/**
 * What reaches a phone, and when, against a real Postgres: the two gallery
 * jobs and the sender run through an event's days, with the clock under the
 * test's control and phones, Expo and the sender that come and go. Runs in CI;
 * opt-in locally, see helpers.ts. The sender claims every due notification in
 * the database.
 */
import { randomUUID } from "crypto";
import { DateTime } from "luxon";
import { AccessLevel, DevicePlatform } from "generated/prisma/client";
import { GalleryOpenNotifyService } from "src/events/gallery-open-notify.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { gallerySchedule } from "src/plans/plans.constants";
import { ExpoPushRequestError } from "src/sdk/expo/expo-push.service";
import { cleanUp, createEvent, createPhoto, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|notice-delivery|";
const TORONTO = "America/Toronto";
const VANCOUVER = "America/Vancouver";
const MINUTE = 60_000;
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
}

describeDbSuite("notice delivery")("gallery notices on their way to a phone, against Postgres", () => {
  const client = newClient();
  const eventIds: string[] = [];
  let received: { to: string; title: string; at: Date }[];
  /** What Expo does with a message; it accepts it when this returns nothing. */
  let expoAnswer: (message: Message) => { status: "error"; message: string; details: { error: string } } | undefined;
  let senderRuns: boolean;

  const expo = {
    send: (messages: Message[]) =>
      Promise.resolve(
        messages.map((message) => {
          const refusal = expoAnswer(message);
          if (refusal) return refusal;
          received.push({ to: message.to, title: message.title, at: new Date() });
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
  const openings = new GalleryOpenNotifyService(client as never, notifications, quietLogger() as never);
  const reminders = new GalleryClosingReminderService(client as never, notifications, quietLogger() as never);
  let sender: NotificationSenderService;

  const at = (local: string, timezone = TORONTO): Date => DateTime.fromISO(local, { zone: timezone }).toJSDate();
  const phoneOf = (userId: string, label = "phone") => `ExponentPushToken[${userId}-${label}]`;
  const phoneIn = (userId: string, timezone: string | null = TORONTO, label?: string) =>
    client.userDevice.create({
      data: { userId, token: phoneOf(userId, label), platform: DevicePlatform.IOS, timezone },
    });

  /** An event in Toronto with a photo, and one member who joined long before it opened and has no phone yet. */
  const schedule = async (date: string, days: number): Promise<string> => {
    const eventId = await createEvent(client, {
      date: new Date(`${date}T00:00:00.000Z`),
      timezone: TORONTO,
      galleryWindowDays: days,
      ...gallerySchedule(date, TORONTO, days, at("2026-01-01T12:00")),
    });
    eventIds.push(eventId);
    const userId = await createUser(client, SUB_PREFIX);
    await client.eventAccess.create({
      data: { eventId, userId, accessLevel: AccessLevel.PARTICIPANT, createdAt: at("2025-12-01T12:00") },
    });
    await createPhoto(client, eventId, userId);
    return userId;
  };

  /** Runs the jobs on the quarter hours and the sender every 5 minutes, from `from` until `to` in Toronto. */
  const run = async (from: string, to: string): Promise<void> => {
    for (let time = at(from).getTime(); time < at(to).getTime(); time += 5 * MINUTE) {
      jest.setSystemTime(time);
      if (time % (15 * MINUTE) === 0) {
        await openings.notifyOpenedGalleries();
        await reminders.remindClosingGalleries();
      }
      if (senderRuns) await sender.sendPending();
    }
  };

  /** What reached a phone, as "when on its owner's clock: what". */
  const receivedBy = (userId: string, timezone = TORONTO, label?: string): string[] =>
    received
      .filter(({ to }) => to === phoneOf(userId, label))
      .map(({ title, at: when }) => `${DateTime.fromJSDate(when, { zone: timezone }).toFormat("dd HH:mm")} ${title}`);

  beforeAll(() => client.$connect());
  beforeEach(() => {
    jest.useFakeTimers({
      now: at("2026-07-01T00:00"),
      doNotFake: [...TIMERS, "nextTick", "hrtime", "performance", "queueMicrotask"],
    });
    received = [];
    expoAnswer = () => undefined;
    senderRuns = true;
    sender = new NotificationSenderService(client as never, expo as never, config as never, quietLogger() as never);
  });
  afterEach(async () => {
    jest.useRealTimers();
    await cleanUp(client, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => client.$disconnect());

  describe("the closing reminder", () => {
    // Open since 28 June; "closes tomorrow" is due on 2 July at 09:00, and the gallery closes when 3 July ends.
    it("reaches someone who allows notifications after 09:00, the same day and once", async () => {
      const userId = await schedule("2026-06-28", 6);

      await run("2026-07-02T08:00", "2026-07-02T09:30");
      await phoneIn(userId);
      await run("2026-07-02T09:30", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["02 09:30 An event closes tomorrow"]);
    });

    it("reaches someone whose phone was gone just as it was sent, once they have one again", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      senderRuns = false;
      await run("2026-07-02T09:00", "2026-07-02T09:05");
      await client.userDevice.deleteMany({ where: { userId } });
      senderRuns = true;
      await run("2026-07-02T09:05", "2026-07-02T10:00");
      expect(await client.notification.findFirst({ where: { userId } })).toMatchObject({ lastError: "no_devices" });

      await phoneIn(userId);
      await run("2026-07-02T10:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["02 10:00 An event closes tomorrow"]);
    });

    it("goes out after an outage that used up its attempts, once", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      jest.spyOn(expo, "send").mockRejectedValue(new ExpoPushRequestError("unavailable", 503, null, null));
      await run("2026-07-02T08:00", "2026-07-02T12:00");
      jest.restoreAllMocks();

      await run("2026-07-02T12:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual([expect.stringMatching(/^02 1[2-4]:\d\d An event closes tomorrow$/)]);
    });

    it("says closes today after an outage of the whole day before", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      jest.spyOn(expo, "send").mockRejectedValue(new ExpoPushRequestError("unavailable", 503, null, null));
      await run("2026-07-02T08:00", "2026-07-03T07:00");
      jest.restoreAllMocks();

      await run("2026-07-03T07:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual([expect.stringMatching(/^03 09:\d\d An event closes today$/)]);
    });

    it("never goes out again to someone who got it on one of two phones", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId, TORONTO, "phone");
      await phoneIn(userId, TORONTO, "tablet");
      expoAnswer = ({ to }) =>
        to === phoneOf(userId, "tablet")
          ? { status: "error", message: "refused", details: { error: "InvalidCredentials" } }
          : undefined;

      await run("2026-07-02T08:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["02 09:00 An event closes tomorrow"]);
    });
  });

  describe("at night", () => {
    it("holds an opening that comes out of an outage at 03:00 until the morning", async () => {
      const userId = await schedule("2026-07-01", 7);
      await phoneIn(userId);
      senderRuns = false;
      await run("2026-07-01T08:00", "2026-07-02T03:00");
      senderRuns = true;

      await run("2026-07-02T03:00", "2026-07-02T12:00");

      expect(receivedBy(userId)).toEqual(["02 09:00 An event is open"]);
    });

    it("goes by the clock of the phone's owner, not the event's", async () => {
      const userId = await schedule("2026-07-01", 7);
      await phoneIn(userId, VANCOUVER);
      senderRuns = false;
      await run("2026-07-01T08:00", "2026-07-02T09:30");
      senderRuns = true;

      await run("2026-07-02T09:30", "2026-07-02T16:00");

      expect(receivedBy(userId, VANCOUVER)).toEqual(["02 09:00 An event is open"]);
    });

    it("does not say closes tomorrow at 23:40, but closes today in the morning", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      senderRuns = false;
      await run("2026-07-02T08:00", "2026-07-02T23:40");
      senderRuns = true;

      await run("2026-07-02T23:40", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["03 09:00 An event closes today"]);
    });

    it("still says closes today late on the last evening, when there is no morning left", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      senderRuns = false;
      await run("2026-07-03T08:00", "2026-07-03T22:00");
      senderRuns = true;

      await run("2026-07-03T22:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["03 22:00 An event closes today"]);
    });
  });
});
