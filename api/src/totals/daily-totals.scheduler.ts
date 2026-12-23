import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";
import { JobLockService } from "src/prisma/job-lock.service";
import { DailyTotalsService } from "./daily-totals.service";

const LOCK_KEY = "totals:daily";
const LOCK_TIMEOUT_MS = 60 * 60_000;

/**
 * Always on, like the other jobs that touch nothing outside this database: it
 * only counts, and a night it doesn't run is a night the dashboard never gets.
 */
@Injectable()
export class DailyTotalsScheduler {
  constructor(
    private readonly dailyTotalsService: DailyTotalsService,
    private readonly jobLock: JobLockService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  // Half an hour past midnight in the reporting zone, so how things stand is close
  // to how the day ended. That is 04:30 or 05:30 UTC, clear of the jobs that start
  // on the hour, and the gallery jobs use the database on every quarter hour anyway.
  @Cron("30 0 * * *", { timeZone: REPORTING_TIME_ZONE, name: jobKey(ALERT_EVENTS.DAILY_TOTALS_RUN_COMPLETED) })
  async handleNight(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Daily totals",
      enabled: true,
      completedEvent: ALERT_EVENTS.DAILY_TOTALS_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.DAILY_TOTALS_RUN_FAILED,
      run: () => this.jobLock.run(LOCK_KEY, LOCK_TIMEOUT_MS, () => this.dailyTotalsService.writeMissingDays()),
    });
  }
}
