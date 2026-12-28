import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { GalleryOpenNotifyScheduler } from "./gallery-open-notify.scheduler";
import { GalleryOpenNotifyService } from "./gallery-open-notify.service";

describe("GalleryOpenNotifyScheduler", () => {
  let scheduler: GalleryOpenNotifyScheduler;
  let galleryOpenNotify: { notifyOpenedGalleries: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    galleryOpenNotify = { notifyOpenedGalleries: jest.fn().mockResolvedValue({ notified: 3, events: 2 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GalleryOpenNotifyScheduler,
        { provide: GalleryOpenNotifyService, useValue: galleryOpenNotify },
        { provide: JobLockService, useValue: buildJobLockMock() },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(GalleryOpenNotifyScheduler);
  });

  it("runs the open-notify pass under runScheduledJob with the gallery-open alert events", async () => {
    await scheduler.handleOpened();

    expect(galleryOpenNotify.notifyOpenedGalleries).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: ALERT_EVENTS.GALLERY_OPEN_NOTIFY_RUN_COMPLETED, notified: 3, events: 2 }),
      "Gallery open notify run completed",
    );

    galleryOpenNotify.notifyOpenedGalleries.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleOpened()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: ALERT_EVENTS.GALLERY_OPEN_NOTIFY_RUN_FAILED }),
      "Gallery open notify run failed",
    );
  });

  it("runs on the quarter hours, 09:00 in every time zone among them, and not in between", () => {
    const cron = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, GalleryOpenNotifyScheduler.prototype.handleOpened) as {
      cronTime: string;
    };

    expect(cron.cronTime).toBe("*/15 * * * *");
  });
});
