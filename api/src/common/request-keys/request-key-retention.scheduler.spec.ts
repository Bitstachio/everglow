import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { RequestKeyRetentionScheduler } from "./request-key-retention.scheduler";
import { RequestKeyRetentionService } from "./request-key-retention.service";

describe("RequestKeyRetentionScheduler", () => {
  let scheduler: RequestKeyRetentionScheduler;
  let retention: { purgeExpired: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };

  beforeEach(async () => {
    retention = { purgeExpired: jest.fn().mockResolvedValue({ requestKeys: 4 }) };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequestKeyRetentionScheduler,
        { provide: RequestKeyRetentionService, useValue: retention },
        { provide: JobLockService, useValue: buildJobLockMock() },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(RequestKeyRetentionScheduler);
  });

  it("deletes old keys and logs a heartbeat with how many there were", async () => {
    await scheduler.handleRetention();

    expect(retention.purgeExpired).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: "request_key.retention.run_completed", requestKeys: 4 }),
      expect.any(String),
    );
  });

  it("logs a failed run instead of throwing out of the cron tick", async () => {
    retention.purgeExpired.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleRetention()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "request_key.retention.run_failed" }),
      expect.any(String),
    );
  });
});
