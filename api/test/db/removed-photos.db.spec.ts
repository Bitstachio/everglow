/**
 * Pushes about removed photos and members against a real Postgres, with the
 * clock under the test's control: what is queued with the removal
 * (src/notifications/removed-photos-push.ts) and the message Expo gets. Runs
 * in CI; opt-in locally, see helpers.ts. Its sender claims every due
 * notification in the database.
 */
import { randomUUID } from "crypto";
import { AccessLevel, DevicePlatform, NotificationType } from "generated/prisma/client";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { ExpoPushRequestError } from "src/sdk/expo/expo-push.service";
import { addMember, cleanUp, createEvent, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|removed-photos|";
const MINUTE = 60_000;
const ONE = "One of your photos was removed";
/** 09:00 the next day, in minutes after 10:00. */
const NINE = 23 * 60;

describeDbSuite("removed photos")("pushes about removals against Postgres", () => {
  const a = newClient();
  const b = newClient();
  /** 10:00 where the event is, and everyone with it: their phones tell no time zone. */
  const start = new Date(new Date().setUTCHours(10, 0, 0, 0));
  const config = {
    get: (key: string) => ({ "notifications.senderEnabled": true, "notifications.maxAttempts": 8 })[key],
  } as never;
  let sent: { minute: number; title: string; body: string; collapseId: string }[];
  /** Runs while Expo has the request. */
  let duringSend: (() => Promise<unknown>) | null;
  /** Expo takes nothing before this minute. */
  let outageUntil: number;
  let eventId: string;
  let userId: string;

  /** Moves the clock the API and Prisma read; real timers keep running. */
  const at = (minutes: number) => jest.setSystemTime(start.getTime() + minutes * MINUTE);
  const expo = {
    send: async (messages: { title: string; body: string; collapseId: string }[]) => {
      const run = duringSend;
      duringSend = null;
      await run?.();
      const minute = (Date.now() - start.getTime()) / MINUTE;
      if (minute < outageUntil) throw new ExpoPushRequestError("unavailable", 503);
      sent.push(...messages.map(({ title, body, collapseId }) => ({ minute, title, body, collapseId })));
      return messages.map(() => ({ status: "ok", id: randomUUID() }));
    },
  };
  const serviceOn = (client: typeof a) =>
    new NotificationsService(client as never, new NotificationPreferencesService(), {} as never, config);
  const remove = (count = 1, { on = a, from = eventId } = {}) =>
    on.$transaction(async (tx) => {
      for (let i = 0; i < count; i++) {
        await serviceOn(on).notifyPhotoRemoved(tx, userId, { eventId: from, photoId: randomUUID() });
      }
    });
  const removeMember = async () => {
    await a.eventAccess.deleteMany({ where: { eventId, userId } });
    await a.eventBan.create({ data: { eventId, userId } });
    await a.$transaction((tx) =>
      serviceOn(a).notify(tx, NotificationType.MEMBER_REMOVED, [userId], { eventId, reportId: randomUUID() }),
    );
  };
  const send = () =>
    new NotificationSenderService(a as never, expo as never, config, quietLogger() as never).sendPending();
  /** What the phone got, looking every five minutes. */
  const pushes = async (from: number, to: number, removeAt: Record<number, number> = {}) => {
    for (let now = from; now <= to; now += 5) {
      at(now);
      if (removeAt[now]) await remove(removeAt[now]);
      await send();
    }
    return sent.map(({ minute, title }) => [minute, title]);
  };

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));
  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  beforeEach(async () => {
    jest.useFakeTimers({
      now: start,
      doNotFake: [
        "setTimeout",
        "setInterval",
        "setImmediate",
        "clearTimeout",
        "clearInterval",
        "clearImmediate",
        "nextTick",
        "hrtime",
        "performance",
        "queueMicrotask",
      ],
    });
    sent = [];
    duringSend = null;
    outageUntil = 0;
    eventId = await createEvent(a);
    userId = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, userId, AccessLevel.PARTICIPANT);
    await a.userDevice.create({
      data: { userId, token: `ExponentPushToken[${userId}]`, platform: DevicePlatform.IOS },
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    await cleanUp(a, [eventId], SUB_PREFIX);
  });

  it("tells about one removed photo after five minutes", async () => {
    expect(await pushes(0, 120, { 0: 1 })).toEqual([[5, ONE]]);
    expect(sent[0].body).toBe("It's no longer in the event.");
  });

  it("counts the photos removed within those minutes in one push", async () => {
    await remove(2);
    at(4);
    await remove();

    expect(await pushes(5, 120)).toEqual([[5, "3 of your photos were removed"]]);
    expect(sent[0].body).toBe("They're no longer in the event.");
  });

  it("sends at most one an hour, which counts the earlier ones and takes their place", async () => {
    const removeAt = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i * 5, 1]));

    expect(await pushes(0, 240, removeAt)).toEqual([
      [5, "2 of your photos were removed"],
      [65, "14 of your photos were removed"],
      [125, "25 of your photos were removed"],
    ]);
    expect(new Set(sent.map(({ collapseId }) => collapseId))).toEqual(new Set([`photos_removed:${eventId}`]));
  });

  it("collects for five minutes again when the last push is long ago", async () => {
    expect(await pushes(0, 200, { 0: 1, 150: 1 })).toEqual([
      [5, ONE],
      [155, "2 of your photos were removed"],
    ]);
  });

  it("does not lose a photo removed while the push is on its way", async () => {
    await remove();
    duringSend = () => remove(1, { on: b });

    expect(await pushes(5, 120)).toEqual([
      [5, ONE],
      [65, "2 of your photos were removed"],
    ]);
  });

  it("does not put a lower number back after an outage of more than an hour", async () => {
    await remove();
    // Removed while Expo fails to take the first push, so it gets a push of its own.
    duringSend = async () => {
      await remove(1, { on: b });
      throw new ExpoPushRequestError("unavailable", 503);
    };
    outageUntil = 90;

    expect(await pushes(5, 360)).toEqual([[expect.any(Number), "2 of your photos were removed"]]);
    const rows = await a.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    expect(rows).toMatchObject([{ status: "SKIPPED", lastError: "counted_later" }, { status: "SENT" }]);
  });

  it("sends one push in the morning when the evening left two waiting", async () => {
    at(10 * 60 + 59);
    await remove();
    at(12 * 60);
    await a.notification.updateMany({ where: { userId }, data: { claimedUntil: new Date(Date.now() + MINUTE) } });
    await remove(1, { on: b });

    expect(await pushes(12 * 60 + 5, NINE + 60)).toEqual([[NINE, "2 of your photos were removed"]]);
  });

  it("counts both of two photos removed at the same moment in one push", async () => {
    await Promise.all([remove(1, { on: a }), remove(1, { on: b })]);

    expect(await pushes(5, 120)).toEqual([[5, "2 of your photos were removed"]]);
  });

  it("keeps two events apart", async () => {
    const other = await createEvent(a);
    await remove(2);
    await remove(1, { from: other });

    expect((await pushes(5, 10)).sort()).toEqual([
      [5, "2 of your photos were removed"],
      [5, ONE],
    ]);
    await a.event.delete({ where: { id: other } });
  });

  it("waits for the morning at night, and then counts all of them", async () => {
    const night = 12 * 60;

    expect(await pushes(night, NINE + 60, { [night]: 1, [night + 240]: 2 })).toEqual([
      [NINE, "3 of your photos were removed"],
    ]);
  });

  it("waits for the morning with a removed member too, and takes the event's time zone for them", async () => {
    at(12 * 60);
    await removeMember();

    expect(await pushes(12 * 60, NINE + 10)).toEqual([[NINE, "You were removed from an event"]]);
  });

  it("says nothing to a member who was let back in by then", async () => {
    at(12 * 60);
    await removeMember();
    await send();
    await a.eventBan.deleteMany({ where: { eventId, userId } });

    expect(await pushes(NINE, NINE + 10)).toEqual([]);
    expect(await a.notification.findFirst({ where: { userId } })).toMatchObject({
      status: "SKIPPED",
      lastError: "let_back_in",
    });
  });

  it("says nothing about an event that was deleted by then", async () => {
    await remove();
    await removeMember();
    await a.event.delete({ where: { id: eventId } });

    expect(await pushes(5, 10)).toEqual([]);
    expect(await a.notification.findMany({ where: { userId }, select: { lastError: true } })).toEqual([
      { lastError: "event_deleted" },
      { lastError: "event_deleted" },
    ]);
  });
});
