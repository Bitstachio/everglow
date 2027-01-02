/**
 * Report pushes against a real Postgres: the rounds kept in the outbox rows
 * (src/notifications/report-push-rounds.ts), from the report being filed to
 * the message Expo gets, with the clock under the test's control, and two
 * instances filing and sending at once. Runs in CI; opt-in locally, see
 * helpers.ts. Its senders claim every due notification in the database.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import {
  AccessLevel,
  DevicePlatform,
  NotificationStatus,
  NotificationType,
  PrismaClient,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ReportsService } from "src/moderation/reports.service";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { ExpoPushRequestError } from "src/sdk/expo/expo-push.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|report-pushes|";
const MINUTE = 60_000;
const TIMERS = [
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "clearImmediate",
] as const;

interface Sent {
  to: string;
  title: string;
  body: string;
  collapseId?: string;
  data: Record<string, string>;
}

describeDbSuite("report pushes")("report pushes against Postgres", () => {
  const a = newClient();
  const b = newClient();
  /** 10:00 where the event is, and the organizers with it: their phones tell no time zone. */
  const morning = new Date(new Date().setUTCHours(10, 0, 0, 0));
  let start = morning;
  let settings: Record<string, unknown>;
  let sent: (Sent & { minute: number })[];
  /** Runs while Expo has the next request. */
  let duringSend: (() => Promise<unknown>) | null;
  /** What Expo does with the next requests, before it accepts them again. */
  let expoFailures: Error[];
  let eventId: string;
  let organizerId: string;
  let uploaderId: string;
  let reporterId: string;

  const config = { get: (key: string) => settings[key] } as never;
  const minute = () => (Date.now() - start.getTime()) / MINUTE;
  /** Moves the clock the API and Prisma read; real timers keep running. */
  const at = (minutes: number) => jest.setSystemTime(start.getTime() + minutes * MINUTE);

  const expo = {
    send: async (messages: Sent[]) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const meanwhile = duringSend;
      duringSend = null;
      await meanwhile?.();
      const failure = expoFailures.shift();
      if (failure) throw failure;
      sent.push(...messages.map((message) => ({ ...message, minute: minute() })));
      return messages.map(() => ({ status: "ok", id: randomUUID() }));
    },
  };
  /** One API instance. `send` is what runs its sender: the kick after a report, or otherwise the minute tick. */
  const instance = (client: PrismaClient, preferences = new NotificationPreferencesService()) => {
    let kicked = false;
    const kick = () => (kicked = true);
    const reports = new ReportsService(
      client as never,
      new AbilityFactory(client as never),
      new PhotoVisibilityService(client as never),
      {} as never,
      {} as never,
      new EvidenceService(client as never, {} as never, {} as never, quietLogger() as never, {} as never),
      new NotificationsService(client as never, preferences, { kick } as never, config),
      { getOrThrow: () => 1000 } as never,
      quietLogger() as never,
    );
    const sender = new NotificationSenderService(client as never, expo as never, config, quietLogger() as never);
    const send = () => {
      const run = kicked ? sender.sendPending() : sender.sendDue();
      kicked = false;
      return run;
    };
    return { reports, send };
  };
  const one = instance(a);
  const two = instance(b);

  const createPerson = async (accessLevel: AccessLevel = AccessLevel.PARTICIPANT) => {
    const id = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, id, accessLevel);
    return id;
  };
  const createOrganizer = async () => {
    const id = await createPerson(AccessLevel.ORGANIZER);
    const token = `ExponentPushToken[${id}]`;
    await a.userDevice.create({ data: { userId: id, token, platform: DevicePlatform.IOS } });
    return id;
  };
  /** Files a report on a photo of its own, through `on`. */
  const report = async (on = one, reason: ReportReason = ReportReason.OTHER, by = reporterId) =>
    on.reports.reportPhoto(await createPhoto(a, eventId, uploaderId), by, { reason });
  const settle = (reportIds?: string[]) =>
    a.report.updateMany({
      where: { eventId, status: ReportStatus.OPEN, ...(reportIds && { id: { in: reportIds } }) },
      data: { status: ReportStatus.DISMISSED, resolvedAt: new Date() },
    });
  const pushes = () => sent.map(({ minute: when, title }) => [when, title]);
  /** One sender tick a minute, up to and including `to`. */
  const tickUntil = async (from: number, to: number, before: (now: number) => Promise<unknown> = async () => {}) => {
    for (let now = from; now <= to; now++) {
      at(now);
      await before(now);
      await one.send();
    }
  };

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));
  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  beforeEach(async () => {
    start = morning;
    jest.useFakeTimers({ now: start, doNotFake: [...TIMERS, "nextTick", "hrtime", "performance", "queueMicrotask"] });
    settings = { "notifications.senderEnabled": true, "notifications.maxAttempts": 8 };
    sent = [];
    expoFailures = [];
    duringSend = null;
    eventId = await createEvent(a);
    organizerId = await createOrganizer();
    uploaderId = await createPerson();
    reporterId = await createPerson();
    // Enough members that a photo takes three reports to hide.
    await createPerson();
  });

  afterEach(async () => {
    jest.useRealTimers();
    await cleanUp(a, [eventId], SUB_PREFIX);
  });

  it("pushes the first report at once, then groups a steady stream at 5, 10, 20, 40 and 60 minutes", async () => {
    await tickUntil(0, 200, () => report());

    expect(sent.map(({ minute: when }) => when)).toEqual([0, 5, 15, 35, 75, 135, 195]);
    // Each says how many wait by then: one is filed every minute and none is settled.
    expect(sent.map(({ title }) => title)).toEqual([
      "A report to check",
      "6 reports to check",
      "16 reports to check",
      "36 reports to check",
      "76 reports to check",
      "136 reports to check",
      "196 reports to check",
    ]);
  });

  it("leaves the database alone between two pushes, and still sends the second in its minute", async () => {
    const watched = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DB_TEST_DATABASE_URL as string }),
      log: [{ emit: "event", level: "query" }],
    });
    let queries = 0;
    watched.$on("query", () => (queries += 1));
    const api = instance(watched);
    // A minute past a quarter hour, so that the next one, when every sender looks, is far off.
    const first = 16 - (Math.floor(start.getTime() / MINUTE) % 15);
    const queriesAt: number[] = [];
    try {
      for (let now = first; now <= first + 8; now++) {
        at(now);
        if (now < first + 2) await report(api);
        queries = 0;
        await api.send();
        queriesAt.push(queries);
      }
    } finally {
      await watched.$disconnect();
    }

    expect(pushes()).toEqual([
      [first, "A report to check"],
      [first + 5, "2 reports to check"],
    ]);
    expect(queriesAt.map((count) => count > 0)).toEqual([true, true, false, false, false, true, false, false, false]);
  });

  it("replaces the earlier push on the phone, and says nothing more once nothing new arrives", async () => {
    await report();
    await one.send();
    at(1);
    for (let i = 0; i < 19; i++) await report();
    await tickUntil(1, 120);

    expect(pushes()).toEqual([
      [0, "A report to check"],
      [5, "20 reports to check"],
    ]);
    expect(new Set(sent.map(({ collapseId }) => collapseId))).toEqual(new Set([`reports:${eventId}`]));
    expect(sent[1].data).toMatchObject({ url: `/events/${eventId}/reports` });
    expect(await a.notification.count({ where: { userId: organizerId } })).toBe(2);
  });

  it("says nothing when what arrived since the last push is settled, though an older report waits", async () => {
    await report();
    await one.send();
    at(1);
    const later = await report();
    await settle([later.id]);
    await tickUntil(2, 10);

    expect(pushes()).toEqual([[0, "A report to check"]]);
    const skipped = await a.notification.findFirst({ where: { userId: organizerId, status: "SKIPPED" } });
    expect(skipped?.lastError).toBe("nothing_new");
  });

  it("says nothing when the queue is empty by the time the push is due", async () => {
    await report();
    await one.send();
    at(1);
    await report();
    await settle();
    await tickUntil(2, 10);

    expect(pushes()).toEqual([[0, "A report to check"]]);
  });

  it("keeps its waits while every report is settled before the next one is filed", async () => {
    await tickUntil(0, 80, async () => {
      await settle();
      await report();
    });

    expect(pushes()).toEqual([0, 5, 15, 35, 75].map((when) => [when, "A report to check"]));
  });

  it("keeps its waits when the queue was emptied while a grouped push waits", async () => {
    await tickUntil(0, 6, () => report());
    expect(pushes().map(([when]) => when)).toEqual([0, 5]);
    // The report of minute 6 waits for minute 15; then the organizer settles everything.
    await settle();
    at(8);
    await report();
    await one.send();
    at(9);
    await report();
    await tickUntil(9, 30);

    expect(pushes().slice(2)).toEqual([[15, "2 reports to check"]]);
  });

  it("starts over after the maximum wait without a push, when the queue was empty too", async () => {
    await tickUntil(0, 5, () => report());
    await settle();
    await tickUntil(6, 64);
    await tickUntil(65, 70, () => report());

    expect(pushes().map(([when]) => when)).toEqual([0, 5, 65, 70]);
  });

  it("starts over after the maximum wait without a push, though reports still wait", async () => {
    await tickUntil(0, 5, () => report());
    await tickUntil(6, 64);
    expect(pushes().map(([when]) => when)).toEqual([0, 5]);

    await tickUntil(65, 71, () => report());

    expect(pushes().slice(2)).toEqual([
      [65, "7 reports to check"],
      [70, "12 reports to check"],
    ]);
  });

  it("keeps the round going for a report after the wait but before the maximum", async () => {
    await tickUntil(0, 5, () => report());
    // The wait after the second push ended at minute 15.
    await tickUntil(30, 51, () => report());

    expect(pushes().map(([when]) => when)).toEqual([0, 5, 30, 50]);
  });

  it("applies changed waits to a round in progress, longer and shorter", async () => {
    await report();
    await one.send();
    at(1);
    await report();
    // Queued for minute 5; by then the first wait is 12 minutes.
    settings["notifications.reportFirstWaitMinutes"] = 12;
    await tickUntil(2, 13);
    expect(pushes().map(([when]) => when)).toEqual([0, 12]);

    // The next one would wait 24 minutes, until 36. Shortened, it is due 4 minutes after the last push.
    await report();
    settings["notifications.reportFirstWaitMinutes"] = 2;
    at(14);
    await report();
    await tickUntil(14, 40);
    expect(pushes().slice(2)).toEqual([[16, "4 reports to check"]]);
  });

  it("never waits longer than the maximum, whatever the first wait", async () => {
    settings["notifications.reportFirstWaitMinutes"] = 4;
    settings["notifications.reportMaxWaitMinutes"] = 7;

    await tickUntil(0, 26, () => report());

    expect(pushes().map(([when]) => when)).toEqual([0, 4, 11, 18, 25]);
  });

  it("sends one push when two instances file and send at the same time", async () => {
    for (let round = 0; round < 15; round++) {
      at(round * 2);
      sent = [];
      await settle();
      const photos = await Promise.all([0, 1, 2, 3].map(() => createPhoto(a, eventId, uploaderId)));
      await Promise.all(
        photos.map(async (photoId, i) => {
          const on = i % 2 ? one : two;
          await on.reports.reportPhoto(photoId, reporterId, { reason: ReportReason.OTHER });
          await on.send();
        }),
      );
      await Promise.all([one.send(), two.send()]);

      expect(sent).toHaveLength(1);
      // Every report is either in that push or has a later one waiting for it.
      const waiting = await a.notification.count({
        where: { userId: organizerId, status: NotificationStatus.PENDING },
      });
      const counted = sent[0].title === "A report to check" ? 1 : Number.parseInt(sent[0].title);
      expect(waiting).toBe(counted === 4 ? 0 : 1);
      await a.notification.deleteMany({ where: { userId: organizerId } });
    }
  });

  it("queues another push for a report filed while one is on its way to Expo", async () => {
    await report();
    let filed!: Promise<unknown>;
    const send = jest.spyOn(expo, "send").mockImplementationOnce(async (messages) => {
      filed = report(two);
      await filed;
      sent.push(...messages.map((message) => ({ ...message, minute: minute() })));
      return messages.map(() => ({ status: "ok", id: randomUUID() }));
    });
    await one.send();
    send.mockRestore();
    await tickUntil(1, 10);

    expect(pushes()).toEqual([
      [0, "A report to check"],
      [5, "2 reports to check"],
    ]);
  });

  it("retries a push Expo did not take with what is waiting by then, as one push", async () => {
    expoFailures = [
      new ExpoPushRequestError("unavailable", 503, null, null),
      new ExpoPushRequestError("x", 503, null, null),
    ];
    await report();
    await one.send(); // Refused: again in a minute.
    await report(two);
    await tickUntil(1, 20);

    expect(pushes()).toEqual([[2, "2 reports to check"]]);
    expect(await a.notification.findMany({ where: { userId: organizerId } })).toEqual([
      expect.objectContaining({ status: NotificationStatus.SENT }),
    ]);
  });

  it("gives a report filed during a long outage its own attempts", async () => {
    const down = () => new ExpoPushRequestError("unavailable", 503, null, null);
    expoFailures = Array.from({ length: 200 }, down);
    await report();
    // The first report's 8 attempts would end at minute 123.
    await tickUntil(0, 110);
    await report();
    await tickUntil(111, 150);
    expoFailures = [];
    await tickUntil(151, 220);

    expect(pushes()).toEqual([[expect.any(Number), "2 reports to check"]]);
  });

  it("says how many photos the reports hide, and counts no report the organizer can't see", async () => {
    const organizedByTwo = await createOrganizer();
    const photoId = await createPhoto(a, eventId, uploaderId);
    const base = { eventId, eventTitle: "Db test", targetType: ReportTargetType.PHOTO, reason: ReportReason.OTHER };
    const members = [await createPerson(), await createPerson()];
    await a.report.createMany({
      data: [
        ...members.map((id) => ({ ...base, photoId, reporterId: id, reportedUserId: uploaderId })),
        // A report about one of the two organizers, whose photo it is, from before they became one.
        { ...base, reporterId, photoId: await createPhoto(a, eventId, organizerId), reportedUserId: organizerId },
        // One for the platform, and one only the platform may see.
        { ...base, reporterId, photoId: await createPhoto(a, eventId, uploaderId), queue: ReportQueue.PLATFORM },
        {
          ...base,
          reporterId,
          photoId: await createPhoto(a, eventId, uploaderId),
          reason: ReportReason.CHILD_SAFETY,
          queue: ReportQueue.PLATFORM,
        },
      ],
    });
    // The third report on the photo hides it, and nothing is known about who filed it.
    await one.reports.reportPhoto(photoId, reporterId, { reason: ReportReason.OTHER });
    await one.send();

    const to = (id: string) =>
      sent.filter((message) => message.to.includes(id)).map(({ title, body }) => [title, body]);
    const hidden = "A photo is hidden until you review it.";
    expect(to(organizerId)).toEqual([["3 reports to check", hidden]]);
    expect(to(organizedByTwo)).toEqual([["4 reports to check", hidden]]);
  });

  it("sends one person's severe reports after the usual waits during the day", async () => {
    await tickUntil(0, 16, () => report(one, ReportReason.VIOLENCE));

    expect(pushes().map(([when]) => when)).toEqual([0, 5, 15]);
  });

  describe("at night", () => {
    /** Minutes from 01:00 until 09:00. */
    const NINE = 8 * 60;

    beforeEach(() => {
      start = new Date(morning.getTime() - 9 * 60 * MINUTE);
      at(0);
    });

    it("keeps the reports of a whole night for one push at 09:00", async () => {
      await tickUntil(0, NINE + 4, async (now) => (now % 30 === 0 && now < NINE ? report() : undefined));

      expect(pushes()).toEqual([[NINE, "16 reports to check"]]);
    });

    it.each([ReportReason.NUDITY_OR_SEXUAL, ReportReason.VIOLENCE])("sends a %s report at once", async (reason) => {
      await report(one, reason);
      await tickUntil(0, NINE + 4);

      expect(pushes()).toEqual([[0, "A report to check"]]);
    });

    it("sends the others with a severe one that joins them, and lets later ones wait again", async () => {
      await report();
      await tickUntil(0, 9);
      at(10);
      await report(one, ReportReason.VIOLENCE);
      await tickUntil(10, 100);
      at(101);
      await report();
      await tickUntil(101, NINE + 4);

      expect(pushes()).toEqual([
        [10, "2 reports to check"],
        [NINE, "3 reports to check"],
      ]);
    });

    it("makes fewer sounds: a person's later severe reports are told in the morning", async () => {
      for (const when of [0, 30, 90]) {
        await tickUntil(Math.max(when - 29, 1), when - 1);
        at(when);
        await report(one, ReportReason.VIOLENCE);
        await one.send();
      }
      await tickUntil(91, NINE + 4);

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [NINE, "3 reports to check"],
      ]);
    });

    it("still sends a severe one by someone else at once", async () => {
      const someoneElse = await createPerson();
      const filed = { 0: reporterId, 30: someoneElse, 60: reporterId, 120: someoneElse } as Record<number, string>;

      await tickUntil(0, NINE + 4, async (now) =>
        filed[now] ? report(one, ReportReason.NUDITY_OR_SEXUAL, filed[now]) : undefined,
      );

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [30, "2 reports to check"],
        [NINE, "4 reports to check"],
      ]);
    });

    it("sends a severe one at once when the earlier one was settled before anyone was told", async () => {
      await report(one, ReportReason.VIOLENCE);
      await settle();
      await one.send();
      expect(pushes()).toEqual([]);

      at(10);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([[10, "A report to check"]]);
    });

    it("sends it at once too when the push in between was only about someone else's", async () => {
      const { id } = await report(one, ReportReason.VIOLENCE);
      await settle([id]);
      await report(one, ReportReason.VIOLENCE, await createPerson());
      await one.send();
      at(10);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [10, "2 reports to check"],
      ]);
    });

    it("sends it at once too when the earlier one went to Everglow before the push", async () => {
      const { id } = await report(one, ReportReason.VIOLENCE);
      await a.report.update({ where: { id }, data: { queue: ReportQueue.PLATFORM, escalatedAt: new Date() } });
      await report(one, ReportReason.VIOLENCE, await createPerson());
      await one.send();
      at(10);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [10, "2 reports to check"],
      ]);
    });

    it("sends it at once too when the earlier one came during a push and was settled before its own", async () => {
      await report(one, ReportReason.VIOLENCE, await createPerson());
      let id = "";
      duringSend = async () => ({ id } = await report(two, ReportReason.VIOLENCE));
      at(1);
      await one.send();
      at(2);
      await settle([id]);
      await tickUntil(3, 9);
      at(10);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([
        [1, "A report to check"],
        [10, "2 reports to check"],
      ]);
    });

    it("sends it at once too when every phone refused the push before", async () => {
      await report(one, ReportReason.VIOLENCE);
      await one.send();
      await a.notificationDelivery.updateMany({
        where: { notification: { userId: organizerId } },
        data: { status: "FAILED" },
      });
      at(10);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [10, "2 reports to check"],
      ]);
    });

    it("sends one person's severe reports at night once, also when one from the day still waits", async () => {
      start = new Date(morning.getTime() + 10.5 * 60 * MINUTE); // 20:30
      const someoneElse = await createPerson();
      // 20:30, then 21:10 by someone else, then 22:10, 23:10 and 00:10.
      const filed = { 0: reporterId, 40: someoneElse, 100: reporterId, 160: reporterId, 220: someoneElse } as Record<
        number,
        string
      >;

      await tickUntil(0, 12.5 * 60 + 4, async (now) =>
        filed[now] ? report(one, ReportReason.VIOLENCE, filed[now]) : undefined,
      );

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [40, "2 reports to check"],
        [100, "3 reports to check"],
        [12.5 * 60, "5 reports to check"],
      ]);
    });

    it("takes two people whose accounts are gone for two people", async () => {
      for (const when of [0, 10]) {
        at(when);
        const person = await createPerson();
        await report(one, ReportReason.VIOLENCE, person);
        await a.user.delete({ where: { id: person } });
        await one.send();
      }

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [10, "2 reports to check"],
      ]);
    });

    it("does not count what a person reported during the day, or the night before", async () => {
      start = new Date(morning.getTime() + 10.5 * 60 * MINUTE); // 20:30
      at(0);
      await report(one, ReportReason.VIOLENCE);
      await one.send();
      at(40); // 21:10
      await report(one, ReportReason.VIOLENCE);
      await one.send();
      await settle();
      at(40 + 24 * 60);
      await report(one, ReportReason.VIOLENCE);
      await one.send();

      expect(pushes()).toEqual([
        [0, "A report to check"],
        [40, "2 reports to check"],
        [40 + 24 * 60, "A report to check"],
      ]);
    });

    it("lets a severe report through that joins a push Expo refused before the night", async () => {
      start = new Date(morning.getTime() + 11 * 60 * MINUTE - MINUTE); // 20:59
      at(0);
      expoFailures = [new ExpoPushRequestError("unavailable", 503, null, null)];
      await report();
      await tickUntil(0, 30);
      expect(sent).toEqual([]);
      at(31);
      await report(one, ReportReason.VIOLENCE);
      await tickUntil(31, 40);

      expect(pushes()).toEqual([[31, "2 reports to check"]]);
    });

    it("goes by the clock of the organizer's phone", async () => {
      await a.userDevice.updateMany({ where: { userId: organizerId }, data: { timezone: "Asia/Tokyo" } }); // 10:00
      await report();
      await one.send();

      expect(pushes()).toEqual([[0, "A report to check"]]);
    });
  });

  it("sends nothing to organizers for a child-safety or intimate-image report", async () => {
    await report(one, ReportReason.CHILD_SAFETY);
    await report(one, ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE);
    await one.send();

    expect(sent).toEqual([]);
    expect(await a.notification.count({ where: { userId: organizerId } })).toBe(0);
  });

  it("leaves out an organizer who turned report pushes off", async () => {
    const preferences = { filterRecipients: () => Promise.resolve([]) } as never;
    await report(instance(a, preferences));
    await one.send();

    expect(sent).toEqual([]);
    expect(await a.notification.count({ where: { userId: organizerId } })).toBe(0);
  });

  it("sends the pushes older code queued, one per photo, as one", async () => {
    const old = (type: NotificationType, data: object, n: number) => ({
      userId: organizerId,
      type,
      data: { eventId, ...data },
      dedupeKey: `${type}:${n}:${organizerId}`,
    });
    await report();
    await a.notification.deleteMany({ where: { userId: organizerId } });
    await report(); // Both kinds of rows wait at once during a deploy.
    await a.notification.createMany({
      data: [
        ...[1, 2, 3].map((n) => old(NotificationType.REPORT_TO_CHECK, { targetKey: `photo:${randomUUID()}` }, n)),
        old(NotificationType.PHOTO_HIDDEN, { photoId: randomUUID() }, 4),
      ],
    });

    await Promise.all([one.send(), two.send()]);
    await tickUntil(1, 70);

    expect(sent).toHaveLength(1);
    expect(sent[0].minute).toBe(0);
    expect(await a.notification.count({ where: { userId: organizerId, status: NotificationStatus.PENDING } })).toBe(0);
  });

  it("does not count reports the organizer filed themselves in push counts or backoff", async () => {
    // Organizer files a report of their own: they cannot resolve it, so it must not inflate
    // later push counts or count as waiting when a member files a report.
    await report(one, ReportReason.OTHER, organizerId);
    await one.send();
    expect(sent).toEqual([]);

    // A member files a report -> push says "A report to check" (1, not 2).
    const first = await report(one, ReportReason.OTHER, reporterId);
    await one.send();
    expect(pushes()).toEqual([[0, "A report to check"]]);

    // Member's report is resolved; only the organizer's own report remains open.
    await settle([first.id]);

    // 10 minutes later a new member report arrives: the wait after the first push is over, so it pushes at once.
    at(10);
    await report(one, ReportReason.OTHER, reporterId);
    await one.send();
    expect(pushes()).toEqual([
      [0, "A report to check"],
      [10, "A report to check"],
    ]);
  });

  it("still counts a report whose reporter deleted their account", async () => {
    const filed = await report(one, ReportReason.OTHER, reporterId);
    await a.report.update({ where: { id: filed.id }, data: { reporterId: null } });
    await one.send();

    expect(pushes()).toEqual([[0, "A report to check"]]);
  });
});
