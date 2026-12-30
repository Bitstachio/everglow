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
  ReportReason,
} from "generated/prisma/client";
import { NotificationPreferencesService } from "src/notifications/notification-preferences.service";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { NotificationsService } from "src/notifications/notifications.service";
import { gallerySchedule } from "src/plans/plans.constants";
import { cleanUp, createEvent, createPhoto, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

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

  const join = async (
    eventId: string,
    {
      access = AccessLevel.PARTICIPANT as AccessLevel,
      joinedAt = "2026-06-01T12:00",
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

      expect(readBy(guest)).toEqual(["An event has 5 photos. Add yours."]);
      expect(readBy(host)).toEqual(["An event has 5 photos. See what others added."]);
      expect(readBy(uploader)).toEqual(["An event has 5 photos. See what others added."]);
      expect(readBy(viewer)).toEqual(["An event has 5 photos. Have a look."]);
    });

    it("leaves out photos hidden since it was queued, and is not sent when that was all", async () => {
      const eventId = await schedule();
      const [guest, uploader] = [await join(eventId), await join(eventId)];
      const [first, second] = await add(eventId, uploader, { count: 2 });
      await queue(eventId, [guest]);
      await report(eventId, first, ReportReason.NUDITY_OR_SEXUAL);

      await sender.sendPending();
      expect(readBy(guest)).toEqual(["An event has its first photo. Add yours."]);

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
      expect(readBy(late)).toEqual(["An event has its first photo. Add yours."]);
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

      expect(readBy(guest)).toEqual(["An event has its first photo. Add yours."]);
    });

    it("says all photos to someone who joined late, once others added one after that", async () => {
      const eventId = await schedule();
      const [guest, other] = [await join(eventId, { joinedAt: "2026-07-02T08:00" }), await join(eventId)];
      await add(eventId, other, { count: 4 });
      await add(eventId, other, { when: "2026-07-02T09:00" });
      await queue(eventId, [guest]);

      await sender.sendPending();

      expect(readBy(guest)).toEqual(["An event has 5 photos. Add yours."]);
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
});
