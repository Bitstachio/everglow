import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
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

  // Every time zone is a multiple of 15 minutes from UTC, so one pass falls on 09:00 in each of them. Passes in
  // between would only keep an idle database awake.
  @Cron("*/15 * * * *", { name: jobKey(ALERT_EVENTS.GALLERY_OPEN_NOTIFY_RUN_COMPLETED) })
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
