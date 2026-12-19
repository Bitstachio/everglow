import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { JobLockService } from "src/prisma/job-lock.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { EvidenceScheduler } from "./evidence.scheduler";
import { EvidenceService } from "./evidence.service";
import { MemberlessEventPurgeService } from "./memberless-event-purge.service";

describe("EvidenceScheduler", () => {
  let scheduler: EvidenceScheduler;
  let evidenceService: { runEvidenceJob: jest.Mock };
  let memberlessEventPurge: { run: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let enabled: boolean;

  const evidenceRun = {
    retried: 1,
    quarantined: 1,
    purgedReports: 3,
    purgedObjects: 2,
    purgeFailed: 0,
    openOlderThanDays: 4,
    holdsLapsed: 1,
    closedTargetGone: 0,
  };
  const purgeRun = { memberlessEventsDeleted: 2, memberlessEventsKept: 5 };

  beforeEach(async () => {
    enabled = true;
    evidenceService = { runEvidenceJob: jest.fn().mockResolvedValue(evidenceRun) };
    memberlessEventPurge = { run: jest.fn().mockResolvedValue(purgeRun) };
    logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EvidenceScheduler,
        { provide: EvidenceService, useValue: evidenceService },
        { provide: MemberlessEventPurgeService, useValue: memberlessEventPurge },
        { provide: JobLockService, useValue: buildJobLockMock() },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string) => (key === "moderation.evidenceJobEnabled" ? enabled : undefined)) },
        },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    scheduler = module.get(EvidenceScheduler);
  });

  it("warns report.evidence_job.disabled at boot when the job is off, and says nothing when it is on", () => {
    scheduler.onApplicationBootstrap();
    expect(logger.warn).not.toHaveBeenCalled();

    enabled = false;
    scheduler.onApplicationBootstrap();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "report.evidence_job.disabled" }),
      expect.stringContaining("MODERATION_EVIDENCE_JOB_ENABLED"),
    );
  });

  it("runs nothing while the job is disabled", async () => {
    enabled = false;

    await scheduler.handleRun();

    expect(evidenceService.runEvidenceJob).not.toHaveBeenCalled();
    expect(memberlessEventPurge.run).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("runs the evidence job before the memberless purge and logs both results in one completed line", async () => {
    await scheduler.handleRun();

    // Closing the last reports on a memberless event is what lets the purge delete it.
    expect(evidenceService.runEvidenceJob.mock.invocationCallOrder[0]).toBeLessThan(
      memberlessEventPurge.run.mock.invocationCallOrder[0],
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ ...evidenceRun, ...purgeRun, event: "report.evidence_job.run_completed" }),
      expect.any(String),
    );
  });

  it("logs report.evidence_job.run_failed instead of throwing out of the cron tick", async () => {
    memberlessEventPurge.run.mockRejectedValue(new Error("db down"));

    await expect(scheduler.handleRun()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "report.evidence_job.run_failed" }),
      expect.any(String),
    );
    expect(logger.info).not.toHaveBeenCalled();
  });
});
