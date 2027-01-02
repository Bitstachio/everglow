import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { NewPhotosNotifyScheduler } from "./new-photos-notify.scheduler";
import { NewPhotosNotifyService } from "./new-photos-notify.service";

describe("NewPhotosNotifyScheduler", () => {
  const settings: Record<string, unknown> = {};
  const logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new NewPhotosNotifyService(
    {} as never,
    {} as never,
    { get: (key: string) => settings[key] } as never,
    logger as never,
  );
  const scheduler = new NewPhotosNotifyScheduler(service, buildJobLockMock() as never, logger as never);
  let pass: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    delete settings["notifications.newPhotosEnabled"];
    pass = jest.spyOn(service, "notifyNewPhotos").mockResolvedValue({ notified: 4, events: 2 });
  });

  it("runs a pass and logs a heartbeat with its counts", async () => {
    await scheduler.handleNewPhotos();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.new_photos_notify.run_completed", notified: 4, events: 2 }),
      expect.any(String),
    );
  });

  it("does nothing once it is switched off", async () => {
    settings["notifications.newPhotosEnabled"] = false;

    await scheduler.handleNewPhotos();

    expect(pass).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("logs a failed run instead of throwing out of the cron tick", async () => {
    pass.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleNewPhotos()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "event.new_photos_notify.run_failed" }),
      expect.any(String),
    );
  });

  it("runs on every quarter hour, so a pass falls on noon in time zones that are not whole hours from UTC", () => {
    const cron = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, NewPhotosNotifyScheduler.prototype.handleNewPhotos) as {
      cronTime: string;
    };

    expect(cron.cronTime).toBe("*/15 * * * *");
  });
});
