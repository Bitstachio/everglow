import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { S3OrphanReconcilerService } from "./s3-orphan-reconciler.service";

const LOCK_KEY = "storage:orphan-reconcile";
const LOCK_TIMEOUT_MS = 12 * 60 * 60_000;

@Injectable()
export class S3OrphanReconcilerScheduler {
  constructor(
    private readonly reconcilerService: S3OrphanReconcilerService,
    private readonly jobLock: JobLockService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  // Daily, off-peak: every run lists every registered prefix end to end, which is not
  // worth doing hourly, and orphans cost money rather than correctness.
  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: jobKey(ALERT_EVENTS.S3_ORPHAN_RECONCILE_RUN_COMPLETED) })
  async handleReconcile(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Orphaned S3 object reconcile",
      enabled: this.configService.get<boolean>("storage.orphanReconcilerEnabled"),
      completedEvent: ALERT_EVENTS.S3_ORPHAN_RECONCILE_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.S3_ORPHAN_RECONCILE_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.reconcilerService.reconcileOrphanedObjects()),
    });
  }
}
