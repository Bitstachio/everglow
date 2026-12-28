import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NotificationStatus, NotificationType, Prisma, Report } from "generated/prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { NOTIFICATION_CATALOGUE, NotificationDataByType, NotificationDefinition } from "./notification-catalogue";
import { NotificationPreferencesService } from "./notification-preferences.service";
import { NotificationSenderService } from "./notification-sender.service";
import { planReportPushes, reportPushWaitsFrom } from "./report-push-rounds";

/**
 * The one way a feature sends a notification (docs/notifications.md §3).
 *
 *   await this.prisma.$transaction(async (tx) => {
 *     ...the change the notification is about...
 *     await this.notifications.notify(tx, NotificationType.X, userIds, { eventId });
 *   });
 *   this.notifications.kick();
 *
 * Queued in the caller's transaction, so a notification exists exactly when
 * the change it is about committed. The dedupe key makes notifying twice for
 * the same occasion a no-op.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly preferences: NotificationPreferencesService,
    private readonly sender: NotificationSenderService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Queues one notification per recipient, to go out at once or not before
   * `sendAt`. Returns how many are new: duplicates and people who opted out
   * are not.
   */
  async notify<T extends NotificationType>(
    tx: Prisma.TransactionClient,
    type: T,
    userIds: string[],
    data: NotificationDataByType[T],
    { sendAt }: { sendAt?: Date } = {},
  ): Promise<number> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return 0;

    const definition = NOTIFICATION_CATALOGUE[type] as NotificationDefinition<NotificationDataByType[T]>;
    const recipients = definition.required ? unique : await this.preferences.filterRecipients(tx, type, unique, data);
    if (recipients.length === 0) return 0;

    const { count } = await tx.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        type,
        data: data as Prisma.InputJsonValue,
        dedupeKey: definition.dedupeKey(userId, data),
        ...(sendAt && { nextAttemptAt: sendAt }),
      })),
      skipDuplicates: true,
    });
    return count;
  }

  /**
   * Leaves out the person whose own change this occasion is: it takes their
   * place in the outbox, already skipped, so no later `notify` tells them.
   */
  async leaveOut<T extends NotificationType>(
    tx: Prisma.TransactionClient,
    type: T,
    userId: string,
    data: NotificationDataByType[T],
  ): Promise<void> {
    const definition = NOTIFICATION_CATALOGUE[type] as NotificationDefinition<NotificationDataByType[T]>;
    await tx.notification.createMany({
      data: {
        userId,
        type,
        data: data as Prisma.InputJsonValue,
        dedupeKey: definition.dedupeKey(userId, data),
        status: NotificationStatus.SKIPPED,
        lastError: "own_change",
      },
      skipDuplicates: true,
    });
  }

  /**
   * Tells these organizers about a report that was just filed, in its
   * transaction: at once, or grouped with others into a later push
   * (report-push-rounds.ts). Returns how many have one due or waiting.
   */
  async notifyReportToCheck(
    tx: Prisma.TransactionClient,
    organizerIds: string[],
    report: Pick<Report, "id" | "createdAt"> & { eventId: string },
  ): Promise<number> {
    if (organizerIds.length === 0) return 0;
    const plans = await planReportPushes(tx, organizerIds, report, reportPushWaitsFrom(this.configService));
    let queued = 0;
    for (const [organizerId, plan] of plans) {
      if (plan.joined) {
        queued += 1;
        continue;
      }
      const { step, sendAt } = plan;
      queued += await this.notify(
        tx,
        NotificationType.REPORT_TO_CHECK,
        [organizerId],
        { eventId: report.eventId, targetKey: `report:${report.id}`, since: report.createdAt.toISOString(), step },
        { sendAt },
      );
    }
    return queued;
  }

  /** Outside a transaction: queue, then send at once. */
  async notifyNow<T extends NotificationType>(
    type: T,
    userIds: string[],
    data: NotificationDataByType[T],
  ): Promise<number> {
    const count = await this.prisma.$transaction((tx) => this.notify(tx, type, userIds, data));
    if (count > 0) this.sender.kick();
    return count;
  }

  /**
   * After the transaction that called `notify` commits: send now rather than
   * at the sender's next tick. Never throws and never waits.
   */
  kick(): void {
    this.sender.kick();
  }
}
