import { Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { GalleryOpenNotifyService } from "./gallery-open-notify.service";

const LOCK_KEY = "events:gallery-open-notify";
const LOCK_TIMEOUT_MS = 60 * 60_000;

@Injectable()
export class GalleryOpenNotifyScheduler {
  constructor(
    private readonly galleryOpenNotify: GalleryOpenNotifyService,
    private readonly jobLock: JobLockService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleOpened(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Gallery open notify",
      enabled: true,
      completedEvent: ALERT_EVENTS.GALLERY_OPEN_NOTIFY_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.GALLERY_OPEN_NOTIFY_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.galleryOpenNotify.notifyOpenedGalleries()),
    });
  }
}
