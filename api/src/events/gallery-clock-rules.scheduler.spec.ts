import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { GalleryClockRulesScheduler } from "./gallery-clock-rules.scheduler";
import { GalleryClockRulesService } from "./gallery-clock-rules.service";

describe("GalleryClockRulesScheduler", () => {
  let scheduler: GalleryClockRulesScheduler;
  let clockRules: { applyCurrentRules: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    clockRules = { applyCurrentRules: jest.fn().mockResolvedValue({ checked: 3, moved: 2 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GalleryClockRulesScheduler,
        { provide: GalleryClockRulesService, useValue: clockRules },
        { provide: JobLockService, useValue: buildJobLockMock() },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(GalleryClockRulesScheduler);
  });

  it("runs the clock-rules pass under runScheduledJob with the clock-rules alert events", async () => {
    await scheduler.handleClockRules();

    expect(clockRules.applyCurrentRules).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: ALERT_EVENTS.GALLERY_CLOCK_RULES_RUN_COMPLETED, checked: 3, moved: 2 }),
      "Gallery clock rules run completed",
    );

    clockRules.applyCurrentRules.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleClockRules()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: ALERT_EVENTS.GALLERY_CLOCK_RULES_RUN_FAILED }),
      "Gallery clock rules run failed",
    );
  });
});
