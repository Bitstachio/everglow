/**
 * A push that waits for a retry while its event is suspended, closed or
 * deleted, against a real Postgres: what the sender reads about the event
 * right before it sends. Opt-in, like notifications.db.spec.ts, and it needs
 * an empty database for the same reason: the sender claims every due
 * notification in it.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import {
  AccessLevel,
  DevicePlatform,
  NotificationStatus,
  NotificationType,
  Prisma,
  PrismaClient,
} from "generated/prisma/client";
import { NotificationSenderService } from "src/notifications/notification-sender.service";
import { noonZone } from "./helpers";

const url = process.env.DB_TEST_DATABASE_URL;
const SUB_PREFIX = "dbtest|ended-events|";

if (!url) {
  console.warn("Skipped the ended events suite: set DB_TEST_DATABASE_URL to an empty, migrated database to run it.");
}
const describeDb = url ? describe : describe.skip;

const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});
const config = {
  get: (key: string) => ({ "notifications.senderEnabled": true, "notifications.maxAttempts": 8 })[key],
};

describeDb("pushes about an event that ended, against Postgres", () => {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
  const eventId = randomUUID();
  const expo = {
    send: jest.fn((messages: object[]) => Promise.resolve(messages.map(() => ({ status: "ok", id: randomUUID() })))),
  };
  let userId: string;

  const queue = (type: NotificationType, data: object) =>
    client.notification.create({
      data: { userId, type, data: { eventId, ...data }, dedupeKey: `${type}:${userId}`, attempts: 1 },
    });

  beforeAll(() => client.$connect());
  afterAll(() => client.$disconnect());

  beforeEach(async () => {
    userId = randomUUID();
    const plan = await client.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    await client.user.create({ data: { id: userId, providerSub: `${SUB_PREFIX}${userId}` } });
    await client.userDevice.create({
      data: { userId, token: `ExponentPushToken[${userId}]`, platform: DevicePlatform.IOS },
    });
    await client.event.create({
      data: {
        id: eventId,
        title: "Db test",
        date: new Date(),
        invitationUrl: `dbtest-${eventId}`,
        planId: plan.id,
        timezone: noonZone(),
        galleryOpensAt: new Date(Date.now() - 3_600_000),
      },
    });
    await client.eventAccess.create({ data: { eventId, userId, accessLevel: AccessLevel.ORGANIZER } });

    await client.eventBan.create({ data: { eventId, userId } });

    await queue(NotificationType.REPORT_TO_CHECK, { targetKey: "photo:1" });
    await queue(NotificationType.PHOTO_HIDDEN, { photoId: randomUUID() });
    await queue(NotificationType.GALLERY_OPENED, {});
    await queue(NotificationType.GALLERY_CLOSING, { window: "1d" });
    await queue(NotificationType.PHOTO_REMOVED, { photoId: randomUUID() });
    await queue(NotificationType.MEMBER_REMOVED, { reportId: randomUUID() });
  });

  afterEach(async () => {
    await client.event.deleteMany({ where: { id: eventId } });
    await client.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
  });

  it.each<[string, Prisma.EventUpdateInput | null, string]>([
    ["suspended", { suspendedAt: new Date() }, "event_suspended"],
    ["closed", { galleryClosedAt: new Date() }, "gallery_closed"],
    ["past its closing time", { galleryClosesAt: new Date(Date.now() - 1000) }, "gallery_closed"],
    ["deleted", null, "not_a_member"],
  ])("sends only the notices about the person, if any, once the event is %s", async (_, change, reason) => {
    if (change) await client.event.update({ where: { id: eventId }, data: change });
    else await client.event.delete({ where: { id: eventId } });

    const sender = new NotificationSenderService(
      client as never,
      expo as never,
      config as never,
      quietLogger() as never,
    );
    const result = await sender.sendPending();

    expect(result).toMatchObject(change ? { claimed: 6, sent: 2, skipped: 4 } : { claimed: 6, sent: 0, skipped: 6 });
    const rows = await client.notification.findMany({ where: { userId } });
    const outcomes = Object.fromEntries(rows.map(({ type, status, lastError }) => [type, lastError ?? status]));
    expect(outcomes).toEqual({
      REPORT_TO_CHECK: reason,
      PHOTO_HIDDEN: reason,
      GALLERY_OPENED: reason,
      GALLERY_CLOSING: reason,
      PHOTO_REMOVED: change ? NotificationStatus.SENT : "event_deleted",
      MEMBER_REMOVED: change ? NotificationStatus.SENT : "event_deleted",
    });
  });
});
