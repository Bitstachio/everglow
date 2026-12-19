import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { NotificationSenderService } from "./notification-sender.service";
import { NotificationsScheduler } from "./notifications.scheduler";

describe("NotificationsScheduler", () => {
  let scheduler: NotificationsScheduler;
  let enabled: boolean;
  let sender: {
    isEnabled: jest.Mock;
    sendPending: jest.Mock;
    checkReceipts: jest.Mock;
    purgeExpired: jest.Mock;
  };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    enabled = true;
    sender = {
      isEnabled: jest.fn(() => enabled),
      sendPending: jest.fn().mockResolvedValue({ claimed: 3, sent: 2 }),
      checkReceipts: jest.fn().mockResolvedValue({ checked: 5, delivered: 4 }),
      purgeExpired: jest.fn().mockResolvedValue({ notifications: 7, devices: 1 }),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsScheduler,
        { provide: NotificationSenderService, useValue: sender },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(NotificationsScheduler);
  });

  describe("at boot", () => {
    it("warns NOTIFICATION_SENDER_DISABLED at boot when the sender is off", () => {
      enabled = false;

      scheduler.onApplicationBootstrap();

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { event: "notification.sender.disabled" },
        expect.stringContaining("NOTIFICATIONS_SENDER_ENABLED"),
      );
    });

    it("says nothing at boot when the sender is on", () => {
      scheduler.onApplicationBootstrap();

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe("ticks", () => {
    it("skips the send and receipt ticks while the sender is off", async () => {
      enabled = false;

      await scheduler.handleSend();
      await scheduler.handleReceipts();

      expect(sender.sendPending).not.toHaveBeenCalled();
      expect(sender.checkReceipts).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("runs retention while the sender is off, since deleting history is not sending", async () => {
      enabled = false;

      await scheduler.handleRetention();

      expect(sender.purgeExpired).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "notification.retention.run_completed", notifications: 7, devices: 1 }),
        expect.any(String),
      );
    });

    it.each([
      [
        "send",
        (s: NotificationsScheduler) => s.handleSend(),
        "sendPending",
        "notification.send.run_completed",
        "notification.send.run_failed",
      ],
      [
        "receipts",
        (s: NotificationsScheduler) => s.handleReceipts(),
        "checkReceipts",
        "notification.receipts.run_completed",
        "notification.receipts.run_failed",
      ],
      [
        "retention",
        (s: NotificationsScheduler) => s.handleRetention(),
        "purgeExpired",
        "notification.retention.run_completed",
        "notification.retention.run_failed",
      ],
    ] as const)(
      "reports each tick under its own completed and failed alert events (%s)",
      async (_tick, handle, method, completedEvent, failedEvent) => {
        await handle(scheduler);

        expect(sender[method]).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ event: completedEvent }),
          expect.any(String),
        );

        logger.info.mockClear();
        sender[method].mockRejectedValueOnce(new Error("db down"));

        await expect(handle(scheduler)).resolves.toBeUndefined();

        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ event: failedEvent }), expect.any(String));
      },
    );
  });
});
