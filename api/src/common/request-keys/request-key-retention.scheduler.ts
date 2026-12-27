import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { RequestKeyRetentionService } from "./request-key-retention.service";

const LOCK_KEY = "request-keys:retention";
const LOCK_TIMEOUT_MS = 30 * 60_000;

/** Deletes old request keys once a day (docs/request-keys.md). Always on, since it touches nothing outside this database. */
@Injectable()
export class RequestKeyRetentionScheduler {
  constructor(
    private readonly retentionService: RequestKeyRetentionService,
    private readonly jobLock: JobLockService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Cron("0 6 * * *", { name: jobKey(ALERT_EVENTS.REQUEST_KEY_RETENTION_RUN_COMPLETED) })
  async handleRetention(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Request key retention",
      enabled: true,
      completedEvent: ALERT_EVENTS.REQUEST_KEY_RETENTION_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.REQUEST_KEY_RETENTION_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.retentionService.purgeExpired()),
    });
  }
}
