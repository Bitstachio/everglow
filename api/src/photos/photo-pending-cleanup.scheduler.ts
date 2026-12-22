import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { PhotoPendingCleanupService } from "./photo-pending-cleanup.service";

const LOCK_KEY = "photos:pending-cleanup";
const LOCK_TIMEOUT_MS = 2 * 60 * 60_000;

@Injectable()
export class PhotoPendingCleanupScheduler {
  constructor(
    private readonly cleanupService: PhotoPendingCleanupService,
    private readonly jobLock: JobLockService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Cron(CronExpression.EVERY_HOUR, { name: jobKey(ALERT_EVENTS.PHOTO_PENDING_CLEANUP_RUN_COMPLETED) })
  async handleCleanup(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Pending photo cleanup",
      enabled: this.configService.get<boolean>("photos.pendingCleanupEnabled"),
      completedEvent: ALERT_EVENTS.PHOTO_PENDING_CLEANUP_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.PHOTO_PENDING_CLEANUP_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.cleanupService.cleanupStalePendingPhotos()),
    });
  }
}
