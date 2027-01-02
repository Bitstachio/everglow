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
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { EventsService } from "src/events/events.service";
import { GalleryOpenNotifyService } from "src/events/gallery-open-notify.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { EventPlanService } from "src/plans/event-plan.service";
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
  let received: { to: string; title: string; at: Date; ticket: string }[];
  /** What Expo does with a message; it accepts it when this returns nothing. */
  let expoAnswer: (message: Message) => { status: "error"; message: string; details: { error: string } } | undefined;
  /** What Apple or Google does with one Expo accepted: takes it, refuses it, or hasn't answered. */
  let receiptAnswer: (to: string) => "ok" | "refused" | "none";
  let refused: { to: string; at: Date }[];
  let senderRuns: boolean;

  const expo = {
    send: (messages: Message[]) =>
      Promise.resolve(
        messages.map((message) => {
          const refusal = expoAnswer(message);
          if (refusal) return refusal;
          const ticket = randomUUID();
          received.push({ to: message.to, title: message.title, at: new Date(), ticket });
          return { status: "ok", id: ticket };
        }),
      ),
    /** One that Apple or Google refused never reached the phone, so it is taken off `received`. */
    getReceipts: (tickets: string[]) => {
      const receipts: Record<string, object> = {};
      for (const push of received.filter(({ ticket }) => tickets.includes(ticket))) {
        const answer = receiptAnswer(push.to);
        if (answer === "ok") receipts[push.ticket] = { status: "ok" };
        if (answer !== "refused") continue;
        receipts[push.ticket] = { status: "error", message: "bad key", details: { error: "InvalidCredentials" } };
        refused.push(push);
      }
      received = received.filter((push) => !refused.includes(push));
      return Promise.resolve(receipts);
    },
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
  const events = new EventsService(
    client as never,
    new AbilityFactory(client as never),
    {} as never,
    {} as never,
    new EventPlanService(client as never),
    new PhotoVisibilityService(client as never),
    openings,
    reminders,
    quietLogger() as never,
  );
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

  /**
   * Runs the jobs and the check of receipts on the quarter hours and the sender every 5 minutes, from `from` until
   * `to` in Toronto.
   */
  const run = async (from: string, to: string): Promise<void> => {
    for (let time = at(from).getTime(); time < at(to).getTime(); time += 5 * MINUTE) {
      jest.setSystemTime(time);
      if (time % (15 * MINUTE) === 0) {
        await openings.notifyOpenedGalleries();
        await reminders.remindClosingGalleries();
        if (senderRuns) await sender.checkReceipts();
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
    receiptAnswer = () => "ok";
    refused = [];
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
    // Everyone told before that day hears it once more at 18:00 on it; who first hears it that day does not.
    const LAST_DAY = "03 18:00 An event closes today";

    it("reaches someone who allows notifications after 09:00, the same day and once", async () => {
      const userId = await schedule("2026-06-28", 6);

      await run("2026-07-02T08:00", "2026-07-02T09:30");
      await phoneIn(userId);
      await run("2026-07-02T09:30", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual(["02 09:30 An event closes tomorrow", LAST_DAY]);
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

      expect(receivedBy(userId)).toEqual(["02 10:00 An event closes tomorrow", LAST_DAY]);
    });

    it("goes out after an outage that used up its attempts, once", async () => {
      const userId = await schedule("2026-06-28", 6);
      await phoneIn(userId);
      jest.spyOn(expo, "send").mockRejectedValue(new ExpoPushRequestError("unavailable", 503, null, null));
      await run("2026-07-02T08:00", "2026-07-02T12:00");
      jest.restoreAllMocks();

      await run("2026-07-02T12:00", "2026-07-04T12:00");

      expect(receivedBy(userId)).toEqual([
        expect.stringMatching(/^02 1[2-4]:\d\d An event closes tomorrow$/),
        LAST_DAY,
      ]);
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

      expect(receivedBy(userId)).toEqual(["02 09:00 An event closes tomorrow", LAST_DAY]);
    });

    describe("that Expo took and Apple or Google refused, which only the receipts say", () => {
      it("goes out again once they take it, on the day it is true", async () => {
        const userId = await schedule("2026-06-28", 6);
        await phoneIn(userId);
        receiptAnswer = () => "refused";
        await run("2026-07-02T08:00", "2026-07-02T11:00");
        expect(receivedBy(userId)).toEqual([]);
        expect(refused.length).toBeGreaterThan(0);

        receiptAnswer = () => "ok";
        await run("2026-07-02T11:00", "2026-07-04T12:00");

        expect(receivedBy(userId)).toEqual([expect.stringMatching(/^02 11:\d\d An event closes tomorrow$/), LAST_DAY]);
      });

      it("says closes today when they refused it all of the day before", async () => {
        const userId = await schedule("2026-06-28", 6);
        await phoneIn(userId);
        receiptAnswer = () => "refused";
        await run("2026-07-02T08:00", "2026-07-03T07:00");
        receiptAnswer = () => "ok";

        await run("2026-07-03T07:00", "2026-07-04T12:00");

        expect(receivedBy(userId)).toEqual(["03 09:00 An event closes today"]);
      });

      it("is not sent at night, nor once the gallery has closed", async () => {
        const userId = await schedule("2026-06-28", 6);
        await phoneIn(userId);
        receiptAnswer = () => "refused";

        await run("2026-07-02T08:00", "2026-07-04T12:00");

        expect(receivedBy(userId)).toEqual([]);
        const hours = refused.map(({ at: when }) => DateTime.fromJSDate(when, { zone: TORONTO }));
        expect(new Set(hours.map(({ day }) => day))).toEqual(new Set([2, 3]));
        // After 21:00 only on the last evening, when no morning is left.
        expect(hours.filter(({ day, hour }) => hour < 9 || (day === 2 && hour >= 21))).toEqual([]);
      });

      it.each(["refused", "none"] as const)(
        "is not sent again when one phone got it and the other: %s",
        async (answer) => {
          const userId = await schedule("2026-06-28", 6);
          await phoneIn(userId, TORONTO, "phone");
          await phoneIn(userId, TORONTO, "tablet");
          receiptAnswer = (to) => (to === phoneOf(userId, "tablet") ? answer : "ok");

          await run("2026-07-02T08:00", "2026-07-04T12:00");

          expect(receivedBy(userId)).toEqual(["02 09:00 An event closes tomorrow", LAST_DAY]);
          // Once for each of the two reminders.
          expect(refused).toHaveLength(answer === "refused" ? 2 : 0);
        },
      );

      it("is not sent again while nobody knows whether they took it", async () => {
        const userId = await schedule("2026-06-28", 6);
        await phoneIn(userId);
        receiptAnswer = () => "none";

        await run("2026-07-02T08:00", "2026-07-04T12:00");

        expect(receivedBy(userId)).toEqual(["02 09:00 An event closes tomorrow", LAST_DAY]);
      });
    });
  });

  describe("an event its host ends early", () => {
    const eventOf = async (userId: string) => {
      const { event } = await client.eventAccess.findFirstOrThrow({ where: { userId }, include: { event: true } });
      return event;
    };
    /** An open event with a photo until the end of 14 July, with a host and a guest who both have a phone. */
    const openEvent = async () => {
      const guestId = await schedule("2026-07-01", 14);
      const hostId = await createUser(client, SUB_PREFIX);
      const { id: eventId } = await eventOf(guestId);
      await client.eventAccess.create({
        // In after it opened, so the only message there can be is about the end.
        data: { eventId, userId: hostId, accessLevel: AccessLevel.ORGANIZER, createdAt: at("2026-07-01T12:00") },
      });
      await Promise.all([phoneIn(guestId), phoneIn(hostId)]);
      return { eventId, guestId, hostId };
    };
    const end = async (when: string, eventId: string, hostId: string) => {
      jest.setSystemTime(at(when));
      await events.deactivate(eventId, hostId);
      await backgroundWorkDone();
    };

    it("tells the guests at once, and not the host", async () => {
      const { eventId, guestId, hostId } = await openEvent();

      await end("2026-07-05T14:02", eventId, hostId);
      await run("2026-07-05T14:05", "2026-07-08T12:00");

      expect(receivedBy(guestId)).toEqual(["05 14:05 An event closes tomorrow", "06 18:00 An event closes today"]);
      expect(receivedBy(hostId)).toEqual([]);
      expect((await eventOf(guestId)).galleryClosesAt).toEqual(at("2026-07-06T23:59:59.999"));
    });

    it("tells them in the morning when it ends at night, on the day it closes", async () => {
      const { eventId, guestId, hostId } = await openEvent();

      await end("2026-07-05T23:10", eventId, hostId);
      await run("2026-07-05T23:15", "2026-07-08T12:00");

      expect(receivedBy(guestId)).toEqual(["06 09:00 An event closes today"]);
    });

    it("says nothing at once when they already heard that it closes that day", async () => {
      const { eventId, guestId, hostId } = await openEvent();
      await run("2026-07-13T08:00", "2026-07-13T12:00");

      await end("2026-07-13T12:00", eventId, hostId);
      await run("2026-07-13T12:00", "2026-07-15T12:00");

      expect(receivedBy(guestId)).toEqual(["13 09:00 An event closes tomorrow", "14 18:00 An event closes today"]);
      expect((await eventOf(guestId)).galleryClosesAt).toEqual(at("2026-07-14T23:59:59.999"));
    });

    it("takes no more photos or people, frees the place, and can't be ended again for more time", async () => {
      const { eventId, hostId } = await openEvent();
      await client.event.update({ where: { id: eventId }, data: { creatorId: hostId } });
      const plans = new EventPlanService(client as never);
      jest.setSystemTime(at("2026-07-05T14:00"));
      expect(await plans.accountUsageFor(hostId)).toMatchObject({ activeEvents: 1 });

      await end("2026-07-05T14:00", eventId, hostId);
      await end("2026-07-06T10:00", eventId, hostId);

      const event = await client.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(event).toMatchObject({
        deactivatedAt: at("2026-07-05T14:00"),
        galleryClosesAt: at("2026-07-06T23:59:59.999"),
      });
      expect(() => plans.assertGalleryOpen(event)).toThrow(ApiException);
      expect(() => plans.assertGalleryNotClosed(event)).toThrow(ApiException);
      expect(await plans.accountUsageFor(hostId)).toEqual({ activeEvents: 0, nextClosingEvent: null });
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

    it("goes by the clock of the phone used last, when someone has two", async () => {
      const userId = await schedule("2026-07-01", 7);
      const seen = async (timezone: string, label: string, lastSeenAt: Date) => {
        const { id } = await phoneIn(userId, timezone, label);
        await client.userDevice.update({ where: { id }, data: { lastSeenAt } });
      };
      await seen(TORONTO, "at home", at("2026-06-20T12:00"));
      await seen(VANCOUVER, "in the pocket", at("2026-06-30T12:00"));
      senderRuns = false;
      await run("2026-07-01T08:00", "2026-07-02T09:30");
      senderRuns = true;

      await run("2026-07-02T09:30", "2026-07-02T16:00"); // 06:30 in Vancouver.

      expect(receivedBy(userId, VANCOUVER, "in the pocket")).toEqual(["02 09:00 An event is open"]);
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
