import { Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { JobLockService } from "src/prisma/job-lock.service";
import { GalleryClockRulesService } from "./gallery-clock-rules.service";

const LOCK_KEY = "events:gallery-clock-rules";
const LOCK_TIMEOUT_MS = 60 * 60_000;

@Injectable()
export class GalleryClockRulesScheduler {
  constructor(
    private readonly clockRules: GalleryClockRulesService,
    private readonly jobLock: JobLockService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async handleClockRules(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Gallery clock rules",
      enabled: true,
      completedEvent: ALERT_EVENTS.GALLERY_CLOCK_RULES_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.GALLERY_CLOCK_RULES_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.clockRules.applyCurrentRules()),
    });
  }
}
