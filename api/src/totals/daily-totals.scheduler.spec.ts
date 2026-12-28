import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { DailyTotalsScheduler } from "./daily-totals.scheduler";
import { DailyTotalsService } from "./daily-totals.service";

describe("DailyTotalsScheduler", () => {
  let scheduler: DailyTotalsScheduler;
  let totals: { writeMissingDays: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    totals = { writeMissingDays: jest.fn().mockResolvedValue({ daysWritten: 3, missedDays: 2 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DailyTotalsScheduler,
        { provide: DailyTotalsService, useValue: totals },
        { provide: JobLockService, useValue: buildJobLockMock() },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(DailyTotalsScheduler);
  });

  it("writes the missing days and logs a heartbeat with how many there were", async () => {
    await scheduler.handleNight();

    expect(totals.writeMissingDays).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "totals.daily.run_completed", daysWritten: 3, missedDays: 2 }),
      expect.any(String),
    );
  });

  it("logs a failed run instead of throwing out of the cron tick", async () => {
    totals.writeMissingDays.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleNight()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "totals.daily.run_failed" }),
      expect.any(String),
    );
  });

  it("runs soon after midnight where the days are counted, not where the server is", () => {
    const cron = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, DailyTotalsScheduler.prototype.handleNight) as object;

    expect(cron).toMatchObject({ cronTime: "30 0 * * *", timeZone: "America/Toronto" });
  });
});
