import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import {
  AccessLevel,
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  PrismaClient,
} from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { DateTime } from "luxon";
import { inspect } from "util";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { PrismaService } from "src/prisma/prisma.service";
import { ExpoPushRequestError, ExpoPushService } from "src/sdk/expo/expo-push.service";
import { NOTIFICATION_CATALOGUE } from "./notification-catalogue";
import { ClaimedNotification } from "./notification-claim";
import {
  DEFAULT_NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_SEND_BATCH_SIZE,
  NOTIFICATION_SEND_MAX_BATCHES_PER_RUN,
} from "./notifications.constants";
import { NotificationSenderService, chunkByMessages, retryDelaySeconds } from "./notification-sender.service";

describe("NotificationSenderService", () => {
  let service: NotificationSenderService;
  let prisma: DeepMockProxy<PrismaClient>;
  let expo: { send: jest.Mock; getReceipts: jest.Mock };
  let config: Record<string, unknown>;
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock; debug: jest.Mock };

  const userId = "11111111-1111-1111-1111-111111111111";
  const lease = new Date(Date.now() + 5 * 60_000);
  const phoneA = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", token: "ExponentPushToken[a]", platform: "IOS" };
  const phoneB = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", token: "ExponentPushToken[b]", platform: "ANDROID" };

  const claim = (overrides: Partial<ClaimedNotification> = {}): ClaimedNotification => ({
    id: "99999999-9999-4999-8999-999999999999",
    userId,
    type: NotificationType.TEST,
    data: { nonce: "n1" },
    createdAt: new Date(),
    attempts: 1,
    claimedUntil: lease,
    ...overrides,
  });

  const withUser = (devices: object[] = [phoneA], deletionStartedAt: Date | null = null) =>
    prisma.user.findMany.mockResolvedValue([{ id: userId, deletionStartedAt, devices }] as never);

  /** A time zone where it is `hour` o'clock now, whenever the tests run. */
  const zoneAt = (hour: number) => {
    const west = ((new Date().getUTCHours() - hour + 36) % 24) - 12;
    return `Etc/GMT${west < 0 ? west : `+${west}`}`;
  };

  /** An event whose gallery opened an hour ago and closes in an hour, where it is noon. */
  const liveEvent = {
    title: "Maya's 30th",
    timezone: zoneAt(12),
    suspendedAt: null as Date | null,
    galleryOpensAt: new Date(Date.now() - 3_600_000),
    galleryClosesAt: new Date(Date.now() + 3_600_000) as Date | null,
    galleryClosedAt: null as Date | null,
    deactivatedAt: null as Date | null,
    underReviewAt: null as Date | null,
  };

  /** One person with one phone, in these events, which are all live unless `event` says otherwise. */
  const withMember = (eventAccesses: { eventId: string; accessLevel: AccessLevel }[], event = liveEvent) =>
    prisma.user.findMany.mockResolvedValue([
      {
        id: userId,
        deletionStartedAt: null,
        suspendedAt: null,
        devices: [phoneA],
        eventAccesses: eventAccesses.map((access) => ({ ...access, event })),
      },
    ] as never);

  /** The event a removal notice is about, which keeps its recipient out. */
  const withRemovalIn = (eventId: string, event: object = {}) =>
    prisma.event.findMany.mockResolvedValue([{ id: eventId, ...liveEvent, bans: [{ userId }], ...event }] as never);

  const claimOnce = (...claims: ClaimedNotification[]) =>
    prisma.$queryRaw.mockResolvedValueOnce(claims as never).mockResolvedValue([] as never);

  /** `size` claims with distinct ids, for one claim query's answer. */
  const claimBatch = (size: number, batch = 0) =>
    Array.from({ length: size }, (_, i) =>
      claim({ id: `${String(batch).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}` }),
    );

  /** A claimed report push, with one report in the organizer's queue for it to count. */
  const claimReportPush = (push: ClaimedNotification) => {
    claimOnce(push);
    prisma.notification.findMany.mockResolvedValue([{ ...push, nextAttemptAt: push.createdAt }] as never);
    prisma.notification.findFirst.mockResolvedValue(null);
    prisma.report.count.mockResolvedValue(1);
    prisma.report.groupBy.mockResolvedValue([] as never);
    prisma.photo.count.mockResolvedValue(0);
  };

  /** The data of the last notification.updateMany on `id`: the one that settled it. */
  const settledAs = (id = claim().id) =>
    prisma.notification.updateMany.mock.calls.filter(([args]) => (args.where as { id: string }).id === id).at(-1)?.[0]
      .data;

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();
    expo = { send: jest.fn(), getReceipts: jest.fn() };
    config = { "notifications.senderEnabled": true, "notifications.maxAttempts": 3 };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    // Interactive transactions run on the same mock; array ones resolve their operations.
    prisma.$transaction.mockImplementation(((arg: unknown) =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(arg as unknown[])) as never);
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationSenderService,
        { provide: PrismaService, useValue: prisma },
        { provide: ExpoPushService, useValue: expo },
        { provide: ConfigService, useValue: { get: (key: string) => config[key] } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();
    service = module.get(NotificationSenderService);
  });

  // Puts back catalogue entries a test replaced.
  afterEach(() => jest.restoreAllMocks());

  describe("sendPending", () => {
    it("sends one message per phone with the catalogue's copy and the link, and marks it SENT", async () => {
      claimOnce(claim());
      withUser([phoneA, phoneB]);
      expo.send.mockResolvedValue([
        { status: "ok", id: "ticket-a" },
        { status: "ok", id: "ticket-b" },
      ]);

      const result = await service.sendPending();

      expect(expo.send).toHaveBeenCalledWith([
        expect.objectContaining({
          to: phoneA.token,
          title: "Everglow",
          data: { url: "/", type: "TEST", notificationId: claim().id },
        }),
        expect.objectContaining({ to: phoneB.token }),
      ]);
      expect(prisma.notificationDelivery.createMany).toHaveBeenCalledWith({
        data: [
          {
            notificationId: claim().id,
            deviceId: phoneA.id,
            status: NotificationDeliveryStatus.TICKETED,
            ticketId: "ticket-a",
          },
          {
            notificationId: claim().id,
            deviceId: phoneB.id,
            status: NotificationDeliveryStatus.TICKETED,
            ticketId: "ticket-b",
          },
        ],
      });
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: claim().id, claimedUntil: lease },
        data: expect.objectContaining({ status: NotificationStatus.SENT, claimedUntil: null }) as object,
      });
      expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0 });
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain(phoneA.token);
    });

    it("posts to the type's Android channel and sends no ttl when the type has none", async () => {
      claimOnce(claim());
      withUser();
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      await service.sendPending();

      const [[message]] = expo.send.mock.calls[0] as [Record<string, unknown>[]];
      expect(message.channelId).toBe("account");
      expect(message).not.toHaveProperty("ttl");
    });

    it.each([
      [NotificationType.REPORT_TO_CHECK, "high"],
      [NotificationType.GALLERY_OPENED, undefined],
    ])("wakes a sleeping Android phone only for a report: %s", async (type, priority) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      const push = claim({ type, data: { eventId, targetKey: "photo:1" } });
      if (type === NotificationType.REPORT_TO_CHECK) claimReportPush(push);
      else claimOnce(push);
      withMember([{ eventId, accessLevel: AccessLevel.ORGANIZER }]);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      await service.sendPending();

      const [[message]] = expo.send.mock.calls[0] as [Record<string, unknown>[]];
      expect(message.priority).toBe(priority);
    });

    it("sends the type's ttl when it has one", async () => {
      jest.replaceProperty(NOTIFICATION_CATALOGUE, "TEST", { ...NOTIFICATION_CATALOGUE.TEST, ttlSeconds: 3600 });
      claimOnce(claim());
      withUser();
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      await service.sendPending();

      const [[message]] = expo.send.mock.calls[0] as [Record<string, unknown>[]];
      expect(message.ttl).toBe(3600);
    });

    it.each([
      ["sends only what is left of the ttl", 600, 3000],
      ["sends a ttl no longer than the type's when the clocks disagree", -600, 3600],
    ])("%s", async (_, ageSeconds, ttl) => {
      jest.replaceProperty(NOTIFICATION_CATALOGUE, "TEST", { ...NOTIFICATION_CATALOGUE.TEST, ttlSeconds: 3600 });
      claimOnce(claim({ createdAt: new Date(Date.now() - ageSeconds * 1000) }));
      withUser();
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      await service.sendPending();

      const [[message]] = expo.send.mock.calls[0] as [Record<string, unknown>[]];
      expect(message.ttl).toBe(ttl);
    });

    it("skips a notification that waited longer than its type's ttl as expired", async () => {
      jest.replaceProperty(NOTIFICATION_CATALOGUE, "TEST", { ...NOTIFICATION_CATALOGUE.TEST, ttlSeconds: 3600 });
      claimOnce(claim({ createdAt: new Date(Date.now() - 3601 * 1000) }));
      withUser();

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "expired" });
      expect(result).toMatchObject({ skipped: 1, sent: 0 });
    });

    describe("a reminder whose copy is only true until the day ends", () => {
      const eventId = "22222222-2222-4222-8222-222222222222";
      const closing = (secondsLeft: number) =>
        claim({
          type: NotificationType.GALLERY_CLOSING,
          data: { eventId, window: "1d", until: new Date(Date.now() + secondsLeft * 1000).toISOString() },
        });

      it("gives phones no longer than that", async () => {
        claimOnce(closing(1800));
        withMember([{ eventId, accessLevel: AccessLevel.VIEWER }]);
        expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

        await service.sendPending();

        const [[message]] = expo.send.mock.calls[0] as [Record<string, unknown>[]];
        expect(message.ttl).toBeGreaterThan(1790);
        expect(message.ttl).toBeLessThanOrEqual(1800);
      });

      it("is skipped as expired after that", async () => {
        claimOnce(closing(-1));
        withMember([{ eventId, accessLevel: AccessLevel.VIEWER }]);

        await service.sendPending();

        expect(expo.send).not.toHaveBeenCalled();
        expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "expired" });
      });
    });

    describe("at night where the recipient is", () => {
      const eventId = "22222222-2222-4222-8222-222222222222";
      const member = { eventId, accessLevel: AccessLevel.PARTICIPANT };
      const at3 = { ...liveEvent, timezone: zoneAt(3), galleryClosesAt: new Date(Date.now() + 5 * 86_400_000) };

      it("puts a push about the event's schedule back until 09:00, with all its attempts", async () => {
        claimOnce(claim({ type: NotificationType.GALLERY_OPENED, data: { eventId }, attempts: 3 }));
        withMember([member], at3);

        const result = await service.sendPending();

        expect(expo.send).not.toHaveBeenCalled();
        expect(result).toMatchObject({ claimed: 1, deferred: 1, skipped: 0 });
        const { nextAttemptAt, ...rest } = settledAs() as { nextAttemptAt: Date };
        expect(rest).toEqual({ claimedUntil: null, lastError: null, attempts: 0 });
        const morning = DateTime.fromJSDate(nextAttemptAt, { zone: at3.timezone });
        expect(morning.toFormat("HH:mm")).toBe("09:00");
        expect(nextAttemptAt.getTime() - Date.now()).toBeLessThanOrEqual(6 * 3_600_000);
      });

      it("skips one that says something no longer true in the morning", async () => {
        const until = new Date(Date.now() + 3_600_000).toISOString();
        claimOnce(claim({ type: NotificationType.GALLERY_CLOSING, data: { eventId, window: "1d", until } }));
        withMember([member], at3);

        await service.sendPending();

        expect(expo.send).not.toHaveBeenCalled();
        expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "expired" });
      });

      it("puts a notice about a removal back too, for someone who is no longer in the event", async () => {
        claimOnce(claim({ type: NotificationType.MEMBER_REMOVED, data: { eventId, reportId: "r1" } }));
        withMember([]);
        // Closing at 06:00 there makes no difference to what it says.
        withRemovalIn(eventId, { timezone: at3.timezone, galleryClosesAt: new Date(Date.now() + 3 * 3_600_000) });

        expect(await service.sendPending()).toMatchObject({ sent: 0, deferred: 1 });
      });
    });

    it("sends a request Expo never answered again under the same id, so the phone shows it once", async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([claim()] as never)
        .mockResolvedValueOnce([claim({ attempts: 2 })] as never);
      withUser([phoneA, phoneB]);
      // The first request timed out: Expo may or may not have sent it.
      expo.send.mockRejectedValueOnce(new ExpoPushRequestError("timeout", null)).mockResolvedValueOnce([
        { status: "ok", id: "ticket-a" },
        { status: "ok", id: "ticket-b" },
      ]);

      await service.sendPending();
      await service.sendPending();

      const requests = expo.send.mock.calls as [Record<string, unknown>[]][];
      expect(requests).toHaveLength(2);
      for (const [[ios, android]] of requests) {
        expect(ios.collapseId).toBe(claim().id);
        expect(ios).not.toHaveProperty("tag");
        expect(android.tag).toBe(claim().id);
        // FCM holds at most 4 collapse keys for a phone that is off and drops the rest.
        expect(android).not.toHaveProperty("collapseId");
      }
    });

    it("stops splitting a refused request once the lease is about to run out", async () => {
      const claimedUntil = new Date(Date.now() + 100_000);
      claimOnce(claim({ claimedUntil }));
      withUser([phoneA, phoneB]);
      const now = Date.now();
      expo.send.mockImplementationOnce(() => {
        jest.spyOn(Date, "now").mockReturnValue(now + 80_000);
        return Promise.reject(new ExpoPushRequestError("bad request", 400));
      });

      const result = await service.sendPending();

      expect(expo.send).toHaveBeenCalledTimes(1);
      expect(settledAs()).toMatchObject({ claimedUntil: null, lastError: "lease_expiring" });
      expect(result).toMatchObject({ retried: 1, sent: 0 });
    });

    it("writes the result of a send again when the database fails, without sending twice", async () => {
      claimOnce(claim());
      withUser();
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);
      prisma.$transaction.mockRejectedValueOnce(new Error("connection lost"));

      const result = await service.sendPending();

      expect(expo.send).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ sent: 1 });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.settle_failed", notifications: 1 }),
        expect.any(String),
      );
    });

    it("renders once per language, falling back to English for a language with no copy", async () => {
      const render = jest.fn(NOTIFICATION_CATALOGUE.TEST.render);
      jest.replaceProperty(NOTIFICATION_CATALOGUE, "TEST", { ...NOTIFICATION_CATALOGUE.TEST, render });
      claimOnce(claim());
      withUser([
        { ...phoneA, locale: "fr-CA" },
        { ...phoneB, locale: "en-CA" },
      ]);
      expo.send.mockResolvedValue([
        { status: "ok", id: "ticket-a" },
        { status: "ok", id: "ticket-b" },
      ]);

      await service.sendPending();

      expect(render).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledWith({ nonce: "n1" }, "en", {
        access: null,
        endedEarly: false,
        name: null,
      });
      const [messages] = expo.send.mock.calls[0] as [{ body: string }[]];
      expect(messages[0].body).toBe(messages[1].body);
    });

    it("FAILs a notification whose stored data no longer matches its type, without sending it", async () => {
      claimOnce(claim({ data: { nonce: 42 } }));
      withUser();

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.FAILED, lastError: "invalid_data" });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.render_failed", reason: "invalid_data" }),
        expect.any(String),
      );
      expect(result).toMatchObject({ failed: 1 });
    });

    it("counts it SENT when one phone takes it, and unregisters a phone Expo says is gone", async () => {
      claimOnce(claim());
      withUser([phoneA, phoneB]);
      expo.send.mockResolvedValue([
        { status: "ok", id: "ticket-a" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      ]);

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [phoneB.id] } } });
      expect(result).toMatchObject({ sent: 1, invalidatedDevices: 1 });
    });

    it("FAILs a notification whose copy throws while rendering, without sending it or logging notification.failed", async () => {
      const render = jest.fn((): never => {
        throw new Error("no copy for this data");
      });
      jest.replaceProperty(NOTIFICATION_CATALOGUE, "TEST", { ...NOTIFICATION_CATALOGUE.TEST, render });
      claimOnce(claim());
      withUser([phoneA, phoneB]);

      const result = await service.sendPending();

      expect(render).toHaveBeenCalledTimes(1);
      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.FAILED, lastError: "render_failed" });
      expect(prisma.notificationDelivery.createMany).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "notification.render_failed",
          reason: "render_failed",
          notificationId: claim().id,
          type: "TEST",
        }),
        expect.any(String),
      );
      // Nothing went to Expo, so there is no per-phone outcome to log.
      expect(logger.info).not.toHaveBeenCalled();
      expect(result).toMatchObject({ claimed: 1, failed: 1, sent: 0 });
    });

    it("skips a notification whose recipient row is gone as account_deleting", async () => {
      claimOnce(claim());
      prisma.user.findMany.mockResolvedValue([]);

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "account_deleting" });
      expect(result).toMatchObject({ claimed: 1, skipped: 1 });
    });

    it("marks it FAILED with the error when every phone refuses it", async () => {
      claimOnce(claim());
      withUser();
      expo.send.mockResolvedValue([{ status: "error", message: "big", details: { error: "MessageTooBig" } }]);

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.FAILED, lastError: "MessageTooBig" });
      expect(result).toMatchObject({ failed: 1 });
    });

    it("raises one credentials alert per request when Apple or Google refuse our credentials", async () => {
      claimOnce(claim());
      withUser([phoneA, phoneB]);
      expo.send.mockResolvedValue([
        { status: "error", message: "bad key", details: { error: "InvalidCredentials" } },
        { status: "error", message: "wrong sender", details: { error: "MismatchSenderId" } },
      ]);

      await service.sendPending();

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        {
          event: ALERT_EVENTS.NOTIFICATION_CREDENTIALS_INVALID,
          severity: "ticket",
          source: "ticket",
          messages: 2,
          codes: { InvalidCredentials: 1, MismatchSenderId: 1 },
          reasons: [],
          platforms: ["IOS", "ANDROID"],
        },
        expect.any(String),
      );
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain(phoneA.token);
    });

    it("skips an account with no phones without calling Expo", async () => {
      claimOnce(claim());
      withUser([]);

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "no_devices" });
      expect(result).toMatchObject({ skipped: 1 });
    });

    it("sends nothing to an account whose deletion has started", async () => {
      claimOnce(claim());
      withUser([phoneA], new Date());

      await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "account_deleting" });
    });

    it("puts it back with a backoff when Expo does not answer", async () => {
      claimOnce(claim({ attempts: 2 }));
      withUser();
      expo.send.mockRejectedValue(new ExpoPushRequestError("down", 503));

      const before = Date.now();
      const result = await service.sendPending();

      const data = settledAs() as { claimedUntil: null; lastError: string; nextAttemptAt: Date };
      expect(data).toMatchObject({ claimedUntil: null, lastError: "http_503" });
      expect(data.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + retryDelaySeconds(2) * 1000);
      expect(result).toMatchObject({ retried: 1, givenUp: 0 });
      expect(prisma.notificationDelivery.createMany).not.toHaveBeenCalled();
    });

    it("waits at least Expo's Retry-After on a 429, and claims no more batches this run", async () => {
      claimOnce(claim({ attempts: 1 }));
      withUser();
      expo.send.mockRejectedValue(new ExpoPushRequestError("slow down", 429, 600));

      const before = Date.now();
      const result = await service.sendPending();

      const data = settledAs() as { lastError: string; nextAttemptAt: Date };
      expect(data.lastError).toBe("http_429");
      expect(data.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + 600_000);
      expect(result).toMatchObject({ retried: 1 });

      prisma.$queryRaw.mockClear();
      await service.sendPending();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it("caps a Retry-After at the longest backoff", async () => {
      claimOnce(claim({ attempts: 1 }));
      withUser();
      expo.send.mockRejectedValue(new ExpoPushRequestError("slow down", 429, 86_400));

      const before = Date.now();
      await service.sendPending();

      const data = settledAs() as { nextAttemptAt: Date };
      expect(data.nextAttemptAt.getTime()).toBeLessThanOrEqual(before + 3600_000 + 1000);
    });

    it("retries a notification every phone refused only for sending too fast", async () => {
      claimOnce(claim({ attempts: 1 }));
      withUser([phoneA, phoneB]);
      expo.send.mockResolvedValue([
        { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      ]);

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ claimedUntil: null, lastError: "MessageRateExceeded" });
      expect(settledAs()).not.toHaveProperty("status");
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [phoneB.id] } } });
      expect(result).toMatchObject({ retried: 1, failed: 0, sent: 0 });
    });

    it("splits a request Expo refuses with a 400 until only the bad message fails", async () => {
      const good1 = claim({ id: "11111111-0000-4000-8000-000000000001" });
      const bad = claim({ id: "11111111-0000-4000-8000-000000000002" });
      const good2 = claim({ id: "11111111-0000-4000-8000-000000000003" });
      claimOnce(good1, bad, good2);
      withUser([phoneA]);
      expo.send.mockImplementation((messages: { data: { notificationId: string } }[]) =>
        messages.some((message) => message.data.notificationId === bad.id)
          ? Promise.reject(new ExpoPushRequestError("invalid", 400, null, "VALIDATION_ERROR"))
          : Promise.resolve(messages.map((message) => ({ status: "ok", id: `t-${message.data.notificationId}` }))),
      );

      const result = await service.sendPending();

      // [g1, bad, g2] -> [g1, bad] -> [g1], [bad]; then [g2].
      expect(expo.send.mock.calls.map(([messages]) => (messages as unknown[]).length)).toEqual([3, 2, 1, 1, 1]);
      expect(settledAs(good1.id)).toMatchObject({ status: NotificationStatus.SENT });
      expect(settledAs(good2.id)).toMatchObject({ status: NotificationStatus.SENT });
      expect(settledAs(bad.id)).toMatchObject({ status: NotificationStatus.FAILED, lastError: "VALIDATION_ERROR" });
      expect(result).toMatchObject({ sent: 2, failed: 1, retried: 0, givenUp: 0 });
    });

    it("retries the whole request on a 5xx, without splitting it", async () => {
      claimOnce(
        claim({ id: "11111111-0000-4000-8000-000000000001" }),
        claim({ id: "11111111-0000-4000-8000-000000000002" }),
      );
      withUser([phoneA]);
      expo.send.mockRejectedValue(new ExpoPushRequestError("down", 502));

      const result = await service.sendPending();

      expect(expo.send).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ retried: 2 });
    });

    it("gives up after the last attempt and raises the alert", async () => {
      claimOnce(claim({ attempts: 3 }));
      withUser();
      expo.send.mockRejectedValue(new ExpoPushRequestError("timeout", null));

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.FAILED, lastError: "network" });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: ALERT_EVENTS.NOTIFICATION_GIVEN_UP, severity: "ticket" }),
        expect.any(String),
      );
      expect(result).toMatchObject({ givenUp: 1 });
    });

    it("does not send again a notification claimed past its attempts, after passes that died", async () => {
      claimOnce(claim({ attempts: 4 }));
      withUser();

      await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.FAILED, lastError: "attempts_exhausted" });
    });

    describe("a notification of a type only a newer version knows, after a rollback", () => {
      const good = "99999999-9999-4999-8999-999999999991";
      const unknown = "99999999-9999-4999-8999-999999999992";
      const batchWith = (attempts: number) =>
        claimOnce(
          claim({ id: unknown, type: "SOMEONE_JOINED" as never, data: { eventId: "e1" }, attempts }),
          claim({ id: good }),
        );

      beforeEach(() => {
        withUser();
        expo.send.mockResolvedValue([{ status: "ok", id: "ticket" }]);
      });

      it("goes back to be tried later, and the others of its batch go out", async () => {
        batchWith(1);

        const result = await service.sendPending();

        expect(result).toMatchObject({ claimed: 2, sent: 1, retried: 1 });
        expect(settledAs(good)).toMatchObject({ status: NotificationStatus.SENT });
        expect(settledAs(unknown)).toMatchObject({ claimedUntil: null, lastError: "unexpected_error" });
        const { nextAttemptAt } = settledAs(unknown) as { nextAttemptAt: Date };
        expect(nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ event: "notification.prepare_failed", notificationId: unknown }),
          expect.any(String),
        );
      });

      // 3 is the last attempt here; 4 is one more, after passes that died.
      it.each([
        [3, "unexpected_error"],
        [4, "attempts_exhausted"],
      ])("is given up after its attempts, with the alert (attempt %i)", async (attempts, lastError) => {
        batchWith(attempts);

        const result = await service.sendPending();

        expect(result).toMatchObject({ sent: 1, givenUp: 1 });
        expect(settledAs(unknown)).toMatchObject({ status: NotificationStatus.FAILED, lastError });
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ event: ALERT_EVENTS.NOTIFICATION_GIVEN_UP, reason: lastError }),
          expect.any(String),
        );
      });
    });

    it("writes nothing and counts nothing for a notification whose lease another pass took over", async () => {
      const lost = claim();
      const kept = claim({ id: "88888888-8888-4888-8888-888888888888" });
      claimOnce(lost, kept);
      withUser([phoneA, phoneB]);
      expo.send.mockResolvedValue([
        { status: "ok", id: "ticket-1" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        { status: "ok", id: "ticket-3" },
        { status: "ok", id: "ticket-4" },
      ]);
      prisma.notification.updateMany.mockImplementation(((args: { where: { id: string } }) =>
        Promise.resolve({ count: args.where.id === lost.id ? 0 : 1 })) as never);

      const result = await service.sendPending();

      // The status write comes first, and only the notification still held gets its deliveries.
      expect(prisma.notification.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.notificationDelivery.createMany.mock.invocationCallOrder[0],
      );
      expect(prisma.notificationDelivery.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.notificationDelivery.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ notificationId: kept.id, ticketId: "ticket-3" }),
          expect.objectContaining({ notificationId: kept.id, ticketId: "ticket-4" }),
        ],
      });
      // The lost pass's DeviceNotRegistered is the new holder's to act on.
      expect(prisma.userDevice.deleteMany).not.toHaveBeenCalled();
      expect(result).toMatchObject({ sent: 1, leaseLost: 1, invalidatedDevices: 0 });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.lease_lost", notificationId: lost.id }),
        expect.any(String),
      );
    });

    it("does not raise the given-up alert when the lease was lost", async () => {
      claimOnce(claim({ attempts: 3 }));
      withUser();
      expo.send.mockRejectedValue(new ExpoPushRequestError("down", 503));
      prisma.notification.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.sendPending();

      expect(logger.error).not.toHaveBeenCalled();
      expect(result).toMatchObject({ givenUp: 0, leaseLost: 1 });
    });

    it("claims at most NOTIFICATION_SEND_MAX_BATCHES_PER_RUN full batches in one run", async () => {
      let batch = 0;
      prisma.$queryRaw.mockImplementation((() =>
        Promise.resolve(claimBatch(NOTIFICATION_SEND_BATCH_SIZE, batch++))) as never);
      withUser([]);

      const result = await service.sendPending();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(NOTIFICATION_SEND_MAX_BATCHES_PER_RUN);
      expect(result).toMatchObject({
        claimed: NOTIFICATION_SEND_MAX_BATCHES_PER_RUN * NOTIFICATION_SEND_BATCH_SIZE,
        skipped: NOTIFICATION_SEND_MAX_BATCHES_PER_RUN * NOTIFICATION_SEND_BATCH_SIZE,
      });
    });

    it("stops claiming after a batch smaller than the batch size", async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce(claimBatch(NOTIFICATION_SEND_BATCH_SIZE, 0) as never)
        .mockResolvedValueOnce(claimBatch(NOTIFICATION_SEND_BATCH_SIZE - 1, 1) as never)
        .mockResolvedValue(claimBatch(NOTIFICATION_SEND_BATCH_SIZE, 2) as never);
      withUser([]);

      const result = await service.sendPending();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ claimed: 2 * NOTIFICATION_SEND_BATCH_SIZE - 1 });
    });

    it("counts a notification SENT with deliveries only for the half of a split request that Expo answered, when the other half got a 5xx", async () => {
      claimOnce(claim());
      withUser([phoneA, phoneB]);
      expo.send
        .mockRejectedValueOnce(new ExpoPushRequestError("invalid", 400, null, "VALIDATION_ERROR"))
        .mockResolvedValueOnce([{ status: "ok", id: "ticket-a" }])
        .mockRejectedValueOnce(new ExpoPushRequestError("down", 502));

      const result = await service.sendPending();

      // [a, b] -> [a] answered, [b] got a 502.
      expect(expo.send.mock.calls.map(([messages]) => (messages as { to: string }[]).map((m) => m.to))).toEqual([
        [phoneA.token, phoneB.token],
        [phoneA.token],
        [phoneB.token],
      ]);
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT, lastError: null });
      expect(prisma.notificationDelivery.createMany).toHaveBeenCalledWith({
        data: [
          {
            notificationId: claim().id,
            deviceId: phoneA.id,
            status: NotificationDeliveryStatus.TICKETED,
            ticketId: "ticket-a",
          },
        ],
      });
      expect(result).toMatchObject({ sent: 1, retried: 0, failed: 0 });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.sent", devices: 2, accepted: 1 }),
        expect.any(String),
      );
    });

    it("skips a queued gallery push to a suspended account as account_suspended", async () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type: NotificationType.GALLERY_OPENED, data: { eventId } }));
      prisma.user.findMany.mockResolvedValue([
        {
          id: userId,
          deletionStartedAt: null,
          suspendedAt: new Date("2026-11-05T11:00:00.000Z"),
          devices: [phoneA],
          eventAccesses: [{ eventId, event: liveEvent }],
        },
      ] as never);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "account_suspended" });
      expect(result).toMatchObject({ skipped: 1, sent: 0 });
    });

    it("skips a queued closing reminder to someone who is no longer a member of the event as not_a_member", async () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type: NotificationType.GALLERY_CLOSING, data: { eventId, window: "1d" } }));
      prisma.user.findMany.mockResolvedValue([
        { id: userId, deletionStartedAt: null, suspendedAt: null, devices: [phoneA], eventAccesses: [] },
      ] as never);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "not_a_member" });
      expect(result).toMatchObject({ skipped: 1, sent: 0 });
    });

    it("sends an event push to a current member, reading only the memberships of the batch's events", async () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(
        claim({ type: NotificationType.GALLERY_OPENED, data: { eventId } }),
        claim({ id: "88888888-8888-4888-8888-888888888888" }),
      );
      withMember([{ eventId, accessLevel: AccessLevel.PARTICIPANT }]);
      expo.send.mockResolvedValue([
        { status: "ok", id: "ticket-1" },
        { status: "ok", id: "ticket-2" },
      ]);

      const result = await service.sendPending();

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            suspendedAt: true,
            eventAccesses: {
              where: { eventId: { in: [eventId] } },
              select: expect.objectContaining({ eventId: true, accessLevel: true }) as object,
            },
          }) as object,
        }),
      );
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
      expect(result).toMatchObject({ sent: 2, skipped: 0 });
    });

    it.each([
      [NotificationType.REPORT_TO_CHECK, AccessLevel.VIEWER, { targetKey: "photo:1" }],
      [NotificationType.REPORT_TO_CHECK, AccessLevel.PARTICIPANT, { targetKey: "photo:1" }],
      [NotificationType.PHOTO_HIDDEN, AccessLevel.VIEWER, { photoId: "pppppppp-pppp-4ppp-8ppp-pppppppppppp" }],
    ])("skips a queued %s to someone who is now a %s of the event as not_an_organizer", async (type, role, data) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      const otherEventId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
      claimOnce(
        claim({ type, data: { eventId, ...data } }),
        claim({
          id: "88888888-8888-4888-8888-888888888888",
          type: NotificationType.GALLERY_OPENED,
          data: { eventId: otherEventId },
        }),
      );
      // Still an organizer elsewhere: only the role in the event the push is about counts.
      withMember([
        { eventId: otherEventId, accessLevel: AccessLevel.ORGANIZER },
        { eventId, accessLevel: role },
      ]);
      expo.send.mockImplementation((messages: object[]) =>
        Promise.resolve(messages.map((_, i) => ({ status: "ok", id: `ticket-${i}` }))),
      );

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "not_an_organizer" });
      expect(result).toMatchObject({ skipped: 1, sent: 1 });
    });

    it.each([
      [NotificationType.REPORT_TO_CHECK, AccessLevel.ORGANIZER, { targetKey: "photo:1" }],
      [NotificationType.PHOTO_HIDDEN, AccessLevel.ORGANIZER, { photoId: "pppppppp-pppp-4ppp-8ppp-pppppppppppp" }],
      [NotificationType.GALLERY_OPENED, AccessLevel.VIEWER, {}],
      [NotificationType.GALLERY_CLOSING, AccessLevel.PARTICIPANT, { window: "1d" }],
    ])("sends a queued %s to a current %s of the event", async (type, role, data) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      const push = claim({ type, data: { eventId, ...data } });
      if (role === AccessLevel.ORGANIZER) claimReportPush(push);
      else claimOnce(push);
      withMember([{ eventId, accessLevel: role }]);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-1" }]);

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
      expect(result).toMatchObject({ sent: 1, skipped: 0 });
    });

    describe("what it says and opens, by the recipient's role as it is sent", () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

      const sentMessage = async (type: NotificationType, role: AccessLevel | null) => {
        claimOnce(claim({ type, data: { eventId, photoId: "p1", reportId: "r1" } }));
        withMember(role === null ? [] : [{ eventId, accessLevel: role }]);
        withRemovalIn(eventId);
        expo.send.mockResolvedValue([{ status: "ok", id: "ticket-1" }]);
        await service.sendPending();
        return (expo.send.mock.calls as unknown as [[{ body: string; data: { url: string } }]][])[0][0][0];
      };

      it.each([
        [AccessLevel.ORGANIZER, "“Maya's 30th.” Add photos as you take them."],
        [AccessLevel.PARTICIPANT, "“Maya's 30th.” Add photos as you take them."],
        [AccessLevel.VIEWER, "“Maya's 30th.” See the photos as people add them."],
      ])("tells a %s that an event opened: %s", async (role, body) => {
        expect((await sentMessage(NotificationType.GALLERY_OPENED, role)).body).toBe(body);
      });

      it.each([
        [NotificationType.MEMBER_REMOVED, null, "/"],
        [NotificationType.PHOTO_REMOVED, null, "/"],
        [NotificationType.PHOTO_REMOVED, AccessLevel.PARTICIPANT, `/events/${eventId}`],
      ])("opens from %s for role %s: %s", async (type, role, url) => {
        expect((await sentMessage(type, role)).data.url).toBe(url);
      });
    });

    it("doesn't name an event that is under review", async () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type: NotificationType.GALLERY_CLOSING, data: { eventId, window: "1d" } }));
      withMember([{ eventId, accessLevel: AccessLevel.PARTICIPANT }], { ...liveEvent, underReviewAt: new Date() });
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      await service.sendPending();

      expect(expo.send).toHaveBeenCalledWith([expect.objectContaining({ body: "Save the photos you want." })]);
    });

    it.each([
      ["sent", () => expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }])],
      ["refused", () => expo.send.mockResolvedValue([{ status: "error", message: "Maya", details: { error: "X" } }])],
      ["not answered", () => expo.send.mockRejectedValue(new ExpoPushRequestError("timeout", null))],
    ])("keeps the event's name out of the outbox and the logs: %s", async (_, answer) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type: NotificationType.GALLERY_OPENED, data: { eventId }, attempts: 3 }));
      withMember([{ eventId, accessLevel: AccessLevel.PARTICIPANT }]);
      answer();

      await service.sendPending();

      expect(JSON.stringify(expo.send.mock.calls)).toContain("Maya");
      const written = [
        ...prisma.notification.updateMany.mock.calls,
        ...prisma.notificationDelivery.createMany.mock.calls,
        ...[logger.info, logger.warn, logger.error].flatMap((log) => log.mock.calls as unknown[]),
      ];
      expect(written.length).toBeGreaterThan(1);
      expect(inspect(written, { depth: null })).not.toContain("Maya");
    });

    const suspended = { ...liveEvent, suspendedAt: new Date("2026-11-05T11:00:00.000Z") };
    const closed = { ...liveEvent, galleryClosedAt: new Date("2026-11-05T11:00:00.000Z") };
    const pastClosingTime = { ...liveEvent, galleryClosesAt: new Date(Date.now() - 1000) };

    it.each(
      [
        [NotificationType.REPORT_TO_CHECK, { targetKey: "photo:1" }] as const,
        [NotificationType.PHOTO_HIDDEN, { photoId: "pppppppp-pppp-4ppp-8ppp-pppppppppppp" }] as const,
        [NotificationType.GALLERY_OPENED, {}] as const,
        [NotificationType.GALLERY_CLOSING, { window: "1d" }] as const,
      ].flatMap(([type, data]) => [
        [type, "was suspended", "event_suspended", suspended, data] as const,
        [type, "was closed", "gallery_closed", closed, data] as const,
        [type, "is past its closing time, before the close job ran", "gallery_closed", pastClosingTime, data] as const,
      ]),
    )("skips a queued %s once the event %s, as %s", async (type, _, reason, event, data) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      // Waiting for a retry since before that.
      claimOnce(claim({ type, data: { eventId, ...data }, attempts: 2 }));
      withMember([{ eventId, accessLevel: AccessLevel.ORGANIZER }], event);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      const result = await service.sendPending();

      expect(expo.send).not.toHaveBeenCalled();
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: reason });
      expect(result).toMatchObject({ skipped: 1, sent: 0 });
    });

    it.each([
      [NotificationType.GALLERY_OPENED, {}, { skipped: 1, sent: 0 }],
      [NotificationType.GALLERY_CLOSING, { window: "1d" }, { skipped: 0, sent: 1 }],
      // It closes the night after now.
      [NotificationType.GALLERY_CLOSING, { window: "7d" }, { skipped: 1, sent: 0 }],
    ])("says nothing untrue about an event that was ended: a queued %s %j", async (type, data, expected) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type, data: { eventId, ...data } }));
      withMember([{ eventId, accessLevel: AccessLevel.ORGANIZER }], { ...liveEvent, deactivatedAt: new Date() });
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      expect(await service.sendPending()).toMatchObject(expected);
      if (expected.skipped) expect(settledAs()).toMatchObject({ lastError: "event_ended" });
      else expect(expo.send).toHaveBeenCalledWith([expect.objectContaining({ title: "An event ended early" })]);
    });

    it.each([
      [NotificationType.PHOTO_REMOVED, { photoId: "pppppppp-pppp-4ppp-8ppp-pppppppppppp" }],
      [NotificationType.MEMBER_REMOVED, { reportId: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr" }],
    ])("still sends a queued %s once the event was suspended and closed", async (type, data) => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimOnce(claim({ type, data: { eventId, ...data } }));
      withMember([{ eventId, accessLevel: AccessLevel.PARTICIPANT }], { ...suspended, ...closed });
      withRemovalIn(eventId);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      const result = await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
      expect(result).toMatchObject({ skipped: 0, sent: 1 });
    });

    it("sends a report push before the gallery opens: members can already be reported", async () => {
      const eventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
      claimReportPush(claim({ type: NotificationType.REPORT_TO_CHECK, data: { eventId, targetKey: "member:1" } }));
      withMember([{ eventId, accessLevel: AccessLevel.ORGANIZER }], {
        ...liveEvent,
        galleryOpensAt: new Date(Date.now() + 3_600_000),
        galleryClosesAt: null,
      });
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      expect(await service.sendPending()).toMatchObject({ skipped: 0, sent: 1 });
    });

    it("still sends an account notice to a suspended account that is no longer a member of the event", async () => {
      claimOnce(
        claim({
          type: NotificationType.MEMBER_REMOVED,
          data: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", reportId: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr" },
        }),
      );
      withRemovalIn("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
      prisma.user.findMany.mockResolvedValue([
        {
          id: userId,
          deletionStartedAt: null,
          suspendedAt: new Date("2026-11-05T11:00:00.000Z"),
          devices: [phoneA],
          eventAccesses: [],
        },
      ] as never);
      expo.send.mockResolvedValue([{ status: "ok", id: "ticket-a" }]);

      const result = await service.sendPending();

      expect(expo.send).toHaveBeenCalledTimes(1);
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
      expect(result).toMatchObject({ sent: 1, skipped: 0 });
    });

    it("skips a suspended account whose deletion has started as account_deleting", async () => {
      claimOnce(
        claim({ type: NotificationType.GALLERY_OPENED, data: { eventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" } }),
      );
      prisma.user.findMany.mockResolvedValue([
        {
          id: userId,
          deletionStartedAt: new Date("2026-11-05T11:30:00.000Z"),
          suspendedAt: new Date("2026-11-05T11:00:00.000Z"),
          devices: [phoneA],
          eventAccesses: [],
        },
      ] as never);

      await service.sendPending();

      expect(settledAs()).toMatchObject({ status: NotificationStatus.SKIPPED, lastError: "account_deleting" });
    });

    it("lets an unexpected error fail the run, leaving the claim to expire and be retried", async () => {
      claimOnce(claim());
      withUser();
      expo.send.mockRejectedValue(new TypeError("bug"));

      await expect(service.sendPending()).rejects.toThrow("bug");
      expect(prisma.notification.updateMany).not.toHaveBeenCalled();
    });

    it("waits for the run a call during the last one asked for, before saying it is idle", async () => {
      prisma.$queryRaw.mockResolvedValue([] as never);

      void service.sendPending();
      void service.sendPending(); // Joins, and asks for one more run.
      await service.whenIdle();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      await expect(service.whenIdle()).resolves.toBeUndefined();
    });

    it("runs once at a time: a second call joins the run in progress", async () => {
      prisma.$queryRaw.mockResolvedValue([] as never);

      const first = service.sendPending();
      const second = service.sendPending();

      expect(second).toBe(first);
      await first;
    });
  });

  describe("sendDue, the minute tick", () => {
    const start = new Date("2026-12-01T10:00:20.000Z");
    const at = (time: string) => jest.setSystemTime(new Date(`2026-12-01T${time}.000Z`));
    /** Runs the tick; the number of times it looked in the outbox. */
    const looksAt = async (time: string) => {
      at(time);
      prisma.$queryRaw.mockClear();
      await service.sendDue();
      return prisma.$queryRaw.mock.calls.length;
    };
    const unsentDueAt = (nextAttemptAt: Date | null) =>
      prisma.notification.findFirst.mockResolvedValue((nextAttemptAt && { nextAttemptAt }) as never);

    beforeEach(() => {
      jest.useFakeTimers({ now: start });
      prisma.$queryRaw.mockResolvedValue([] as never);
      unsentDueAt(null);
    });

    afterEach(() => jest.useRealTimers());

    it("leaves the database alone while nothing waits, and looks again on the quarter hour", async () => {
      expect(await looksAt("10:00:20")).toBe(1); // The first tick after boot.
      prisma.notification.findFirst.mockClear();

      for (const time of ["10:01:00", "10:07:00", "10:14:00"]) expect(await looksAt(time)).toBe(0);
      expect(prisma.notification.findFirst).not.toHaveBeenCalled();
      await expect(service.sendDue()).resolves.toMatchObject({ claimed: 0, sent: 0 });

      expect(await looksAt("10:15:00")).toBe(1);
      expect(await looksAt("10:16:00")).toBe(0);
    });

    it("looks in the minute an unsent notification is due", async () => {
      unsentDueAt(new Date("2026-12-01T10:05:00.000Z"));
      expect(await looksAt("10:00:20")).toBe(1);

      expect(await looksAt("10:04:00")).toBe(0);
      expect(await looksAt("10:05:00")).toBe(1);
      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: { status: NotificationStatus.PENDING },
        orderBy: { nextAttemptAt: "asc" },
        select: { nextAttemptAt: true },
      });
    });

    it("keeps looking while another pass holds a notification that is due", async () => {
      unsentDueAt(new Date("2026-12-01T09:59:00.000Z"));

      for (const time of ["10:00:20", "10:01:00", "10:02:00"]) expect(await looksAt(time)).toBe(1);
    });

    it("sends what a kick brings at once, and learns from that run when to look next", async () => {
      await looksAt("10:00:20");
      at("10:03:30");
      unsentDueAt(new Date("2026-12-01T10:08:00.000Z"));
      prisma.$queryRaw.mockClear();

      service.kick();
      await service.whenIdle();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(await looksAt("10:07:00")).toBe(0);
      expect(await looksAt("10:08:00")).toBe(1);
    });

    it("looks again at the next tick after a run that failed", async () => {
      await looksAt("10:00:20");
      at("10:15:00");
      prisma.$queryRaw.mockRejectedValueOnce(new Error("db down"));
      await expect(service.sendDue()).rejects.toThrow("db down");

      expect(await looksAt("10:16:00")).toBe(1);
    });

    it("looks again at the next tick after a kick that failed, though nothing was due before it", async () => {
      expect(await looksAt("10:00:20")).toBe(1);
      expect(await looksAt("10:02:00")).toBe(0);
      at("10:03:30");
      prisma.$queryRaw.mockRejectedValueOnce(new Error("db down"));

      service.kick();
      await service.whenIdle();

      expect(await looksAt("10:04:00")).toBe(1);
    });

    it("looks again at the next tick after a run that stopped at its last full batch", async () => {
      for (let batch = 0; batch < NOTIFICATION_SEND_MAX_BATCHES_PER_RUN; batch++) {
        prisma.$queryRaw.mockResolvedValueOnce(claimBatch(NOTIFICATION_SEND_BATCH_SIZE, batch) as never);
      }
      prisma.user.findMany.mockResolvedValue([]);
      expect(await looksAt("10:00:20")).toBe(NOTIFICATION_SEND_MAX_BATCHES_PER_RUN);

      expect(await looksAt("10:01:00")).toBe(1);
    });
  });

  describe("kick", () => {
    it("does nothing while the sender is disabled", () => {
      config["notifications.senderEnabled"] = false;

      service.kick();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it("keeps a stopping API waiting until what it sends has been written", async () => {
      claimOnce(claim());
      withUser();
      let expoAnswers!: () => void;
      const asked = new Promise<void>((resolve) => {
        expo.send.mockImplementation(() => {
          resolve();
          return new Promise((answer) => (expoAnswers = () => answer([{ status: "ok", id: "ticket" }])));
        });
      });

      service.kick();
      await asked;
      let stopped = false;
      const stop = backgroundWorkDone().then(() => (stopped = true));
      await new Promise((resolve) => setImmediate(resolve));
      expect(stopped).toBe(false);

      expoAnswers();
      await stop;
      expect(settledAs()).toMatchObject({ status: NotificationStatus.SENT });
    });

    it("logs notification.send.kick_failed instead of rejecting when a kicked run throws", async () => {
      prisma.$queryRaw.mockRejectedValue(new Error("db down"));

      expect(() => service.kick()).not.toThrow();
      await service.whenIdle();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.send.kick_failed", err: expect.any(Error) as Error }),
        expect.any(String),
      );
    });
  });

  describe("checkReceipts", () => {
    const now = new Date("2026-11-05T12:00:00.000Z");
    const ticketedAt = new Date("2026-11-05T08:00:00.000Z");

    // pg_try_advisory_xact_lock: this replica gets the run.
    beforeEach(() => prisma.$queryRaw.mockResolvedValue([{ locked: true }] as never));

    it("does nothing while another replica holds the receipts lock", async () => {
      prisma.$queryRaw.mockResolvedValue([{ locked: false }] as never);

      const result = await service.checkReceipts(now);

      expect(prisma.notificationDelivery.findMany).not.toHaveBeenCalled();
      expect(expo.getReceipts).not.toHaveBeenCalled();
      expect(result).toMatchObject({ checked: 0, ranElsewhere: true });
      const [strings, key] = prisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
      expect(strings.join("?")).toContain("pg_try_advisory_xact_lock");
      expect(key).toBe("notifications:receipts");
    });

    it("marks delivered and failed receipts and unregisters phones that are gone", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id, createdAt: ticketedAt },
        { id: "d2", ticketId: "t2", deviceId: phoneB.id, createdAt: ticketedAt },
        { id: "d3", ticketId: "t3", deviceId: phoneA.id, createdAt: ticketedAt },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: { status: "ok" },
        t2: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      });
      prisma.userDevice.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.checkReceipts(now);

      expect(expo.getReceipts).toHaveBeenCalledWith(["t1", "t2", "t3"]);
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["d1"] } },
        data: { status: NotificationDeliveryStatus.DELIVERED },
      });
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["d2"] } },
        data: { status: NotificationDeliveryStatus.FAILED, error: "DeviceNotRegistered" },
      });
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ id: phoneB.id, lastSeenAt: { lt: ticketedAt } }] },
      });
      expect(logger.info).toHaveBeenCalledWith(
        { event: "notification.device.invalidated", deviceIds: [phoneB.id], unregistered: 1 },
        expect.any(String),
      );
      // t3 has no receipt yet: left TICKETED for the next run.
      expect(result).toEqual({ checked: 2, delivered: 1, failed: 1, invalidatedDevices: 1, rateLimited: 0 });
    });

    it("raises the credentials alert for receipts that say our credentials are broken", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id },
        { id: "d2", ticketId: "t2", deviceId: phoneB.id },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: { status: "error", message: "bad key", details: { error: "InvalidCredentials" } },
        t2: { status: "error", message: "bad key", details: { error: "InvalidCredentials" } },
      });

      await service.checkReceipts(now);

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: ALERT_EVENTS.NOTIFICATION_CREDENTIALS_INVALID,
          source: "receipt",
          messages: 2,
          codes: { InvalidCredentials: 2 },
        }),
        expect.any(String),
      );
    });

    it("warns once per page with why Apple or Google refused", async () => {
      const refusal = (message: string) => ({
        status: "error",
        message,
        details: { error: "ProviderError", apns: { reason: "BadTopic", statusCode: 400 } },
      });
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id },
        { id: "d2", ticketId: "t2", deviceId: phoneA.id },
        { id: "d3", ticketId: "t3", deviceId: phoneB.id },
        { id: "d4", ticketId: "t4", deviceId: phoneB.id },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: refusal(`${phoneA.token} failed`),
        t2: refusal(`${phoneB.token} failed`),
        t3: { status: "error", message: "try later", details: { error: "ExpoError" } },
        // Handled: it has a line of its own.
        t4: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      });
      prisma.userDevice.deleteMany.mockResolvedValue({ count: 1 });

      await service.checkReceipts(now);

      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        {
          event: "notification.receipt.refused",
          messages: 3,
          codes: { ProviderError: 2, ExpoError: 1 },
          reasons: ["reason=BadTopic statusCode=400"],
        },
        expect.any(String),
      );
    });

    it("raises the credentials alert for a problem Expo reports as Google's", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneB.id },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: {
          status: "error",
          message: "There was an unknown error with the FCM server.",
          details: { error: "ProviderError", fault: "fcm", fcm: { error: "MismatchSenderId" } },
        },
      });

      await service.checkReceipts(now);

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: ALERT_EVENTS.NOTIFICATION_CREDENTIALS_INVALID,
          codes: { MismatchSenderId: 1 },
          reasons: ["error=MismatchSenderId"],
        }),
        expect.any(String),
      );
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["d1"] } },
        data: { status: NotificationDeliveryStatus.FAILED, error: "MismatchSenderId" },
      });
    });

    it("marks a rate-limited receipt FAILED and warns, without resending", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } },
      });

      const result = await service.checkReceipts(now);

      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["d1"] } },
        data: { status: NotificationDeliveryStatus.FAILED, error: "MessageRateExceeded" },
      });
      expect(prisma.notification.updateMany).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.receipt.rate_limited", deliveries: 1 }),
        expect.any(String),
      );
      expect(result).toMatchObject({ failed: 1, rateLimited: 1 });
    });

    it("reads past a full page of 1000 tickets and stops after ten pages in one run", async () => {
      let page = 0;
      prisma.notificationDelivery.findMany.mockImplementation((() => {
        const p = String(page++).padStart(2, "0");
        return Promise.resolve(
          Array.from({ length: 1000 }, (_, i) => ({
            id: `d-${p}-${String(i).padStart(4, "0")}`,
            ticketId: `t-${p}-${String(i).padStart(4, "0")}`,
            deviceId: phoneA.id,
          })),
        );
      }) as never);
      // No receipt is ready yet, so each page writes nothing.
      expo.getReceipts.mockResolvedValue({});

      const result = await service.checkReceipts(now);

      expect(prisma.notificationDelivery.findMany).toHaveBeenCalledTimes(10);
      expect(expo.getReceipts).toHaveBeenCalledTimes(10);
      const wheres = prisma.notificationDelivery.findMany.mock.calls.map(
        ([args]) => (args?.where as { ticketId: unknown }).ticketId,
      );
      // The first page starts at any ticket; each later one after the last ticket of the page before.
      expect(wheres[0]).toEqual({ not: null });
      expect(wheres[1]).toEqual({ gt: "t-00-0999" });
      expect(wheres[9]).toEqual({ gt: "t-08-0999" });
      expect(prisma.notificationDelivery.findMany.mock.calls[0][0]).toMatchObject({
        orderBy: { ticketId: "asc" },
        take: 1000,
      });
      expect(result).toMatchObject({ checked: 0 });
    });

    it("fails the receipts run and writes nothing when Expo's receipt request fails", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id },
      ] as never);
      expo.getReceipts.mockRejectedValue(new ExpoPushRequestError("down", 503));

      await expect(service.checkReceipts(now)).rejects.toBeInstanceOf(ExpoPushRequestError);

      expect(prisma.notificationDelivery.updateMany).not.toHaveBeenCalled();
      expect(prisma.userDevice.deleteMany).not.toHaveBeenCalled();
    });

    it("keeps a phone that registered again after the ticket when its late DeviceNotRegistered receipt arrives", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValueOnce([
        { id: "d1", ticketId: "t1", deviceId: phoneA.id, createdAt: ticketedAt },
      ] as never);
      expo.getReceipts.mockResolvedValue({
        t1: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      });

      // Postgres matches no row: the phone's lastSeenAt is after the ticket.
      prisma.userDevice.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.checkReceipts(now);

      // The delivery is still marked FAILED with the code.
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["d1"] } },
        data: { status: NotificationDeliveryStatus.FAILED, error: "DeviceNotRegistered" },
      });
      // The phone is deleted only if nobody registered it since the ticket.
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ id: phoneA.id, lastSeenAt: { lt: ticketedAt } }] },
      });
      expect(result).toMatchObject({ checked: 1, failed: 1, invalidatedDevices: 0 });
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.device.invalidated" }),
        expect.any(String),
      );
    });

    it("only reads tickets old enough to have a receipt and young enough that Expo still has it", async () => {
      prisma.notificationDelivery.findMany.mockResolvedValue([]);

      await service.checkReceipts(now);

      expect(prisma.notificationDelivery.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: NotificationDeliveryStatus.TICKETED,
            createdAt: { lte: new Date("2026-11-05T11:45:00.000Z"), gte: new Date("2026-11-04T12:00:00.000Z") },
          }) as object,
        }),
      );
      expect(expo.getReceipts).not.toHaveBeenCalled();
    });
  });

  describe("purgeExpired", () => {
    beforeEach(() => prisma.$queryRaw.mockResolvedValue([{ locked: true }] as never));

    it("does nothing while another replica holds the retention lock", async () => {
      prisma.$queryRaw.mockResolvedValue([{ locked: false }] as never);

      const result = await service.purgeExpired();

      expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
      expect(result).toEqual({ notifications: 0, devices: 0, ranElsewhere: true });
    });

    it("deletes notifications past retention and phones not seen for months", async () => {
      config["notifications.retentionDays"] = 90;
      config["notifications.deviceStaleDays"] = 270;
      prisma.notification.deleteMany.mockResolvedValue({ count: 4 });
      prisma.userDevice.deleteMany.mockResolvedValue({ count: 1 });
      const now = new Date("2026-11-05T00:00:00.000Z");

      const result = await service.purgeExpired(now);

      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: { createdAt: { lt: new Date("2026-08-07T00:00:00.000Z") } },
      });
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({
        where: { lastSeenAt: { lt: new Date("2026-02-08T00:00:00.000Z") } },
      });
      expect(result).toEqual({ notifications: 4, devices: 1 });
    });
  });
});

describe("retryDelaySeconds", () => {
  it("doubles from a minute and stops at an hour", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(retryDelaySeconds)).toEqual([60, 120, 240, 480, 960, 1920, 3600]);
    expect(retryDelaySeconds(20)).toBe(3600);
  });

  // docs/notifications.md §4 promises about 2 hours of retries. The waits
  // between the first and the last of the default attempts are that window.
  it("spreads the default attempts over about two hours", () => {
    const waits = Array.from({ length: DEFAULT_NOTIFICATION_MAX_ATTEMPTS - 1 }, (_, i) => retryDelaySeconds(i + 1));

    expect(DEFAULT_NOTIFICATION_MAX_ATTEMPTS).toBe(8);
    expect(waits.reduce((sum, wait) => sum + wait, 0)).toBe(123 * 60);
  });
});

describe("chunkByMessages", () => {
  const item = (devices: number) =>
    ({ devices: Array.from({ length: devices }, (_, i) => ({ id: `${i}`, token: `t${i}` })) }) as never;

  it("fills Expo requests up to 100 messages without splitting a notification", () => {
    const chunks = chunkByMessages([item(60), item(30), item(20), item(100)]);

    expect(chunks.map((chunk) => chunk.length)).toEqual([2, 1, 1]);
  });
});
