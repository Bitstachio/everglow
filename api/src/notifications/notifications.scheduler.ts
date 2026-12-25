import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { jobKey, runScheduledJob } from "src/common/scheduling/run-scheduled-job";
import { NotificationSenderService } from "./notification-sender.service";

/**
 * The sender's backstop and its upkeep (docs/notifications.md §4). Most
 * notifications go out from the kick right after their transaction commits;
 * the minute tick retries what failed, sends report pushes whose turn has
 * come, and every quarter of an hour sends what a kick missed. A tick with
 * nothing due does not touch the database, and logs its heartbeat all the same.
 */
@Injectable()
export class NotificationsScheduler implements OnApplicationBootstrap {
  constructor(
    private readonly sender: NotificationSenderService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  onApplicationBootstrap(): void {
    if (this.sender.isEnabled()) return;
    this.logger.warn(
      { event: ALERT_EVENTS.NOTIFICATION_SENDER_DISABLED },
      "The notification sender is disabled: notifications queue up and nothing is sent. " +
        "Unset NOTIFICATIONS_SENDER_ENABLED or set it to true.",
    );
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: jobKey(ALERT_EVENTS.NOTIFICATION_SEND_RUN_COMPLETED) })
  async handleSend(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Notification send",
      enabled: this.sender.isEnabled(),
      completedEvent: ALERT_EVENTS.NOTIFICATION_SEND_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.NOTIFICATION_SEND_RUN_FAILED,
      run: () => this.sender.sendDue(),
    });
  }

  @Cron("*/15 * * * *", { name: jobKey(ALERT_EVENTS.NOTIFICATION_RECEIPTS_RUN_COMPLETED) })
  async handleReceipts(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Notification receipts",
      enabled: this.sender.isEnabled(),
      completedEvent: ALERT_EVENTS.NOTIFICATION_RECEIPTS_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.NOTIFICATION_RECEIPTS_RUN_FAILED,
      run: () => this.sender.checkReceipts(),
    });
  }

  // Deleting history is not sending, so it runs even with the sender off.
  @Cron("0 5 * * *", { name: jobKey(ALERT_EVENTS.NOTIFICATION_RETENTION_RUN_COMPLETED) })
  async handleRetention(): Promise<void> {
    await runScheduledJob(this.logger, {
      name: "Notification retention",
      enabled: true,
      completedEvent: ALERT_EVENTS.NOTIFICATION_RETENTION_RUN_COMPLETED,
      failedEvent: ALERT_EVENTS.NOTIFICATION_RETENTION_RUN_FAILED,
      run: () => this.sender.purgeExpired(),
    });
  }
}
