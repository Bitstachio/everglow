import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { NewPhotosNotifyService } from "./new-photos-notify.service";

const LOCK_KEY = "photos:new-photos-notify";
const LOCK_TIMEOUT_MS = 2 * 60 * 60_000;

@Injectable()
export class NewPhotosNotifyScheduler {
  constructor(
    private readonly newPhotos: NewPhotosNotifyService,
    private readonly jobLock: JobLockService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  // Every time zone is a multiple of 15 minutes from UTC, so one pass falls on noon in each of them.
  @Cron("*/15 * * * *", { name: jobKey(ALERT_EVENTS.NEW_PHOTOS_NOTIFY_RUN_COMPLETED) })
  async handleNewPhotos(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "New photos notify",
      enabled: this.newPhotos.isEnabled(),
      completedEvent: ALERT_EVENTS.NEW_PHOTOS_NOTIFY_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.NEW_PHOTOS_NOTIFY_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.newPhotos.notifyNewPhotos()),
    });
  }
}
