import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { GalleryClosingReminderScheduler } from "./gallery-closing-reminder.scheduler";
import { GalleryClosingReminderService } from "./gallery-closing-reminder.service";

describe("GalleryClosingReminderScheduler", () => {
  let scheduler: GalleryClosingReminderScheduler;
  let reminders: { remindClosingGalleries: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    reminders = {
      remindClosingGalleries: jest.fn().mockResolvedValue({ reminded1d: 4, reminded7d: 2, events1d: 2, events7d: 1 }),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GalleryClosingReminderScheduler,
        { provide: GalleryClosingReminderService, useValue: reminders },
        { provide: JobLockService, useValue: buildJobLockMock() },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(GalleryClosingReminderScheduler);
  });

  it("runs the reminder pass and logs a heartbeat with its counts", async () => {
    await scheduler.handleReminders();

    expect(reminders.remindClosingGalleries).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "event.gallery_closing_reminder.run_completed",
        durationMs: expect.any(Number) as number,
        reminded1d: 4,
        reminded7d: 2,
        events1d: 2,
        events7d: 1,
      }),
      expect.any(String),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs a failed run instead of throwing out of the cron tick", async () => {
    reminders.remindClosingGalleries.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleReminders()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.gallery_closing_reminder.run_failed" }),
      expect.any(String),
    );
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("runs on every quarter hour, so a pass falls on 09:00 in time zones that are not whole hours from UTC", () => {
    const cron = Reflect.getMetadata(
      SCHEDULE_CRON_OPTIONS,
      GalleryClosingReminderScheduler.prototype.handleReminders,
    ) as {
      cronTime: string;
    };

    expect(cron.cronTime).toBe("*/15 * * * *");
  });
});
