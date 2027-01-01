import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  AccessLevel,
  DevicePlatform,
  Event,
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  Prisma,
} from "generated/prisma/client";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS, ALERT_SEVERITY } from "src/common/logging/alert-events.constants";
import { trackBackgroundWork } from "src/common/shutdown/background-work";
import { galleryNoticeWaitsUntil, nextNoticeMorning } from "src/plans/gallery-notice-hours";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { runExclusively } from "src/prisma/advisory-lock";
import { PrismaService } from "src/prisma/prisma.service";
import {
  EXPO_MAX_MESSAGES_PER_REQUEST,
  EXPO_MAX_RECEIPT_IDS_PER_REQUEST,
  ExpoPushRequestError,
  ExpoPushService,
} from "src/sdk/expo/expo-push.service";
import { PushRefusal, isCredentialError, refusalOf } from "src/sdk/expo/expo-push-refusal";
import {
  EXPO_DEVICE_NOT_REGISTERED,
  EXPO_MESSAGE_RATE_EXCEEDED,
  ExpoPushMessage,
  ExpoPushTicket,
} from "src/sdk/expo/expo-push.types";
import { eventNameForPush } from "./event-name";
import {
  EventAsSent,
  NotificationChannel,
  NotificationLocale,
  RenderedNotification,
  notificationDefinitionOf,
  resolveNotificationLocale,
} from "./notification-catalogue";
import { ClaimedNotification, claimDueNotifications } from "./notification-claim";
import { countNewPhotos } from "./new-photos-push";
import { isCountedInLaterPush } from "./removed-photos-push";
import { REPORT_PUSH_TYPES, prepareReportPush, reportPushWaitsFrom } from "./report-push-rounds";
import {
  DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS,
  DEFAULT_NOTIFICATION_MAX_ATTEMPTS,
  DEFAULT_NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_IDLE_LOOK_MS,
  NOTIFICATION_LEASE_MARGIN_SECONDS,
  NOTIFICATION_RECEIPT_MAX_AGE_HOURS,
  NOTIFICATION_RECEIPT_MIN_AGE_MINUTES,
  NOTIFICATION_RETRY_BASE_SECONDS,
  NOTIFICATION_RETRY_MAX_SECONDS,
  NOTIFICATION_SEND_BATCH_SIZE,
  NOTIFICATION_SEND_MAX_BATCHES_PER_RUN,
  NOTIFICATION_SETTLE_RETRY_DELAYS_MS,
} from "./notifications.constants";

export interface SendRunResult {
  claimed: number;
  sent: number;
  failed: number;
  skipped: number;
  retried: number;
  /** Put back untried: a report push too soon after the last one, or a push that waits for the recipient's morning. */
  deferred: number;
  givenUp: number;
  invalidatedDevices: number;
  /** Claims another pass took over after this one's lease ran out; nothing was written for them. */
  leaseLost: number;
}

export interface ReceiptRunResult {
  checked: number;
  delivered: number;
  failed: number;
  invalidatedDevices: number;
  /** Receipts that said MessageRateExceeded. Logged, not resent (docs/notifications.md §4). */
  rateLimited: number;
  /** Another replica held the receipts lock, so this one did nothing. */
  ranElsewhere?: true;
}

export interface RetentionRunResult {
  notifications: number;
  devices: number;
  /** Another replica held the retention lock, so this one did nothing. */
  ranElsewhere?: true;
}

interface Device {
  id: string;
  token: string;
  platform: DevicePlatform;
  locale: string | null;
  timezone: string | null;
}

/** A claimed notification with what to send and where: one message per phone, in its language. */
interface Outgoing {
  claim: ClaimedNotification;
  devices: (Device & { rendered: RenderedNotification })[];
  channel: NotificationChannel;
  /** A later push with the same key takes this one's place on the phone. */
  replaceKey: string;
  ttlSeconds?: number;
}

/** Expo's ticket for one message, or why its request got none. */
type Answer = ExpoPushTicket | { status: "request_failed"; reason: string; retryAfterSeconds: number };

/**
 * How one claimed notification ends this pass, and what that writes. Nothing
 * is written unless the pass still holds the lease (`settle`).
 */
interface Outcome {
  claim: ClaimedNotification;
  kind: "sent" | "failed" | "skipped" | "retried" | "deferred" | "given_up";
  /** Stored as lastError: an Expo code or a short reason. Null when sent cleanly. */
  reason: string | null;
  /** For "retried" and "deferred": when to try again. */
  nextAttemptAt?: Date;
  deliveries?: Prisma.NotificationDeliveryCreateManyInput[];
  invalidDeviceIds?: string[];
  /** For the sent/failed log line. */
  devices?: number;
  accepted?: number;
}

const MAX_RECEIPT_PAGES_PER_RUN = 10;

// Receipts and retention run on one replica at a time (runExclusively). The
// timeouts are well past a run's length: 10 receipt pages at Expo's 10 s
// request timeout, and two deletes.
const RECEIPTS_LOCK_KEY = "notifications:receipts";
const RECEIPTS_LOCK_TIMEOUT_MS = 10 * 60_000;
const RETENTION_LOCK_KEY = "notifications:retention";
const RETENTION_LOCK_TIMEOUT_MS = 30 * 60_000;

const emptyReceiptResult = (): ReceiptRunResult => ({
  checked: 0,
  delivered: 0,
  failed: 0,
  invalidatedDevices: 0,
  rateLimited: 0,
});

/** Different reasons one log line names; the rest are most likely the same problem. */
const MAX_REASONS_PER_LINE = 5;

/** Refusals of one request or receipt page, for a log line: how many, per code, and why. */
const summarize = (refusals: PushRefusal[]) => {
  const codes: Record<string, number> = {};
  for (const { code } of refusals) codes[code] = (codes[code] ?? 0) + 1;
  const reasons = [...new Set(refusals.map(({ reason }) => reason))].filter(Boolean).slice(0, MAX_REASONS_PER_LINE);
  return { messages: refusals.length, codes, reasons };
};

/** Seconds to wait after a failed attempt: 1, 2, 4, 8, 16, 32 minutes, then an hour each. */
export const retryDelaySeconds = (attempts: number): number =>
  Math.min(NOTIFICATION_RETRY_BASE_SECONDS * 2 ** Math.max(0, attempts - 1), NOTIFICATION_RETRY_MAX_SECONDS);

/**
 * Seconds left of the type's ttl since the notification was queued, or until
 * its copy stops being true when that comes first; 0 when none. Undefined when
 * it has no ttl.
 */
const ttlLeftSeconds = ({ type, createdAt, data }: ClaimedNotification, now = Date.now()): number | undefined => {
  const { ttlSeconds, validUntil, isData } = notificationDefinitionOf(type);
  if (ttlSeconds === undefined) return undefined;
  const until = isData(data) ? validUntil?.(data)?.getTime() : undefined;
  const left = Math.min(ttlSeconds - (now - createdAt.getTime()) / 1000, ((until ?? Infinity) - now) / 1000);
  return Math.min(ttlSeconds, Math.max(0, Math.ceil(left)));
};

const noneSent = (): SendRunResult => ({
  claimed: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
  retried: 0,
  deferred: 0,
  givenUp: 0,
  invalidatedDevices: 0,
  leaseLost: 0,
});

/**
 * Sends the outbox through Expo, checks receipts, and deletes what is past
 * retention (docs/notifications.md §4). Push tokens are never logged.
 *
 * Each notification is sent once unless what Expo did with a request is
 * unknown: no answer came, or the result could not be written. It is then
 * sent again, since Expo has no idempotency key, and replaces the first copy
 * on the phone instead of adding a second.
 */
@Injectable()
export class NotificationSenderService {
  private running: Promise<SendRunResult> | null = null;
  private rerun = false;
  /** Set by a 429: no new batch is claimed before then, so the rest waits in the outbox, unattempted. */
  private pausedUntil = 0;
  /** When the outbox may next hold something due, as the last run left it; 0 until a run has looked. */
  private lookAgainAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly expo: ExpoPushService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  isEnabled(): boolean {
    return this.configService.get<boolean>("notifications.senderEnabled") === true;
  }

  /** Send now, in the background. A kick during a run makes it run once more. Never throws. */
  kick(): void {
    if (!this.isEnabled()) return;
    this.sendPending().catch((error: unknown) => {
      this.logger.error(
        { err: error as Error, event: "notification.send.kick_failed" },
        "Sending notifications after a commit failed; the next run retries",
      );
    });
  }

  /**
   * Resolves once no run is in progress, including the run a kick during
   * the last one asked for. For scripts that must not close the database
   * under a run.
   */
  async whenIdle(): Promise<void> {
    while (this.running) {
      await this.running.catch(() => undefined);
    }
  }

  /**
   * The minute tick: a run when something is due, and nothing otherwise, so
   * that an idle database can go to sleep (docs/notifications.md §4).
   */
  async sendDue(): Promise<SendRunResult> {
    return Date.now() < this.lookAgainAt ? noneSent() : this.sendPending();
  }

  /** One run at a time per process; a call during a run joins it and asks for another. */
  sendPending(): Promise<SendRunResult> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = trackBackgroundWork(
      this.runSend().finally(() => {
        this.running = null;
        if (this.rerun) {
          this.rerun = false;
          this.kick();
        }
      }),
    );
    return this.running;
  }

  private async runSend(): Promise<SendRunResult> {
    const result = noneSent();
    // Until this run has seen the outbox empty, a run that fails or stops early is followed by another at the next tick.
    this.lookAgainAt = 0;
    for (let batch = 0; batch < NOTIFICATION_SEND_MAX_BATCHES_PER_RUN; batch++) {
      if (Date.now() < this.pausedUntil) break;
      const claimed = await claimDueNotifications(this.prisma, NOTIFICATION_SEND_BATCH_SIZE);
      result.claimed += claimed.length;
      if (claimed.length > 0) await this.sendBatch(claimed, result);
      if (claimed.length < NOTIFICATION_SEND_BATCH_SIZE) {
        this.lookAgainAt = await this.nextLookAt();
        break;
      }
    }
    return result;
  }

  /**
   * When the earliest unsent notification is due, retries and report pushes
   * that wait their turn included. What is queued later brings its own kick.
   * A kick this process never got (another one queued it and died) is made up
   * for on the quarter hour, when the gallery jobs wake the database anyway.
   */
  private async nextLookAt(): Promise<number> {
    const next = await this.prisma.notification.findFirst({
      where: { status: NotificationStatus.PENDING },
      orderBy: { nextAttemptAt: "asc" },
      select: { nextAttemptAt: true },
    });
    const quarterHour = (Math.floor(Date.now() / NOTIFICATION_IDLE_LOOK_MS) + 1) * NOTIFICATION_IDLE_LOOK_MS;
    return Math.min(next?.nextAttemptAt.getTime() ?? Infinity, quarterHour);
  }

  private async sendBatch(claimed: ClaimedNotification[], result: SendRunResult): Promise<void> {
    const maxAttempts = this.maxAttempts();
    const eventIds = [...new Set(claimed.map(eventIdOf).filter((eventId): eventId is string => eventId !== null))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(claimed.map((claim) => claim.userId))] } },
      select: {
        id: true,
        deletionStartedAt: true,
        suspendedAt: true,
        devices: {
          // The phone used last tells where they are.
          orderBy: { lastSeenAt: "desc" },
          select: { id: true, token: true, platform: true, locale: true, timezone: true },
        },
        // Only the events this batch is about: enough to tell whether each recipient is in theirs now, as what,
        // and whether the event is still live.
        eventAccesses: {
          where: { eventId: { in: eventIds } },
          select: {
            eventId: true,
            accessLevel: true,
            event: {
              select: {
                title: true,
                timezone: true,
                suspendedAt: true,
                galleryOpensAt: true,
                galleryClosesAt: true,
                galleryClosedAt: true,
                deactivatedAt: true,
                underReviewAt: true,
              },
            },
          },
        },
      },
    });
    const usersById = new Map(users.map((user) => [user.id, user]));
    const removals = await this.eventsOfRemovals(claimed);

    const outgoing: Outgoing[] = [];
    const settled: Outcome[] = [];
    const decide = async (claim: ClaimedNotification): Promise<void> => {
      if (claim.attempts > maxAttempts) {
        // Claimed again after passes that died mid-send: stop here rather than loop. Before anything that can throw.
        settled.push({ claim, kind: "given_up", reason: "attempts_exhausted" });
        return;
      }
      const user = usersById.get(claim.userId);
      const eventId = eventIdOf(claim);
      const isForMembers = eventId !== null && isForMembersOnly(claim);
      const access = eventId === null ? undefined : user?.eventAccesses.find((row) => row.eventId === eventId);
      const removal = eventId !== null && isRemoval(claim) ? removals.get(eventId) : undefined;
      const event = access?.event ?? removal;
      const waitsUntil = event ? this.waitsUntil(claim, user?.devices ?? [], event) : null;
      const over = access && notificationDefinitionOf(claim.type).needsLiveEvent ? whyOver(claim, access.event) : null;
      if (ttlLeftSeconds(claim) === 0) {
        // Waited too long, as after the sender was off: "closes tomorrow" is no longer true.
        settled.push({ claim, kind: "skipped", reason: "expired" });
      } else if (!user || user.deletionStartedAt) {
        settled.push({ claim, kind: "skipped", reason: "account_deleting" });
      } else if (isForMembers && user.suspendedAt) {
        // Only account notices reach a suspended account (docs/notifications.md §4).
        settled.push({ claim, kind: "skipped", reason: "account_suspended" });
      } else if (isForMembers && !access) {
        // Queued before they left or were removed: the event is no longer theirs to hear about.
        settled.push({ claim, kind: "skipped", reason: "not_a_member" });
      } else if (access && isForOrganizers(claim) && access.accessLevel !== AccessLevel.ORGANIZER) {
        // Queued before they were demoted: they can no longer open the reports the push is about.
        settled.push({ claim, kind: "skipped", reason: "not_an_organizer" });
      } else if (over) {
        // Queued before the event was suspended or closed: what it says is no longer true, or can't be acted on.
        settled.push({ claim, kind: "skipped", reason: over });
      } else if (isRemoval(claim) && eventId !== null && !removal) {
        settled.push({ claim, kind: "skipped", reason: "event_deleted" });
      } else if (
        claim.type === NotificationType.MEMBER_REMOVED &&
        !removal?.bans.some(({ userId }) => userId === claim.userId)
      ) {
        // An organizer let them back in while it waited for the morning.
        settled.push({ claim, kind: "skipped", reason: "let_back_in" });
      } else if (user.devices.length === 0) {
        settled.push({ claim, kind: "skipped", reason: "no_devices" });
      } else if (waitsUntil && !isForOrganizers(claim)) {
        // Night where they are. "Closes tomorrow" is not kept for a morning it is no longer true on: the closing
        // job queues "closes today" then, as this one was never sent.
        const expires = ttlLeftSeconds(claim, waitsUntil.getTime()) === 0;
        settled.push(
          expires
            ? { claim, kind: "skipped", reason: "expired" }
            : { claim, kind: "deferred", reason: null, nextAttemptAt: waitsUntil },
        );
      } else {
        const ready = await this.prepare(claim, waitsUntil, result);
        if (!ready) return;
        const rendered = this.render(ready, user.devices, {
          access: access?.accessLevel ?? null,
          endedEarly: Boolean(access?.event.deactivatedAt),
          name: access ? nameToShow(access.event) : null,
        });
        if (typeof rendered === "string") settled.push({ claim, kind: "failed", reason: rendered });
        else outgoing.push(rendered);
      }
    };
    for (const claim of claimed) {
      try {
        await decide(claim);
      } catch (error) {
        // One this version can't handle, such as a type only a newer one knows, must not hold back the others.
        this.logger.error(
          { err: error as Error, event: "notification.prepare_failed", notificationId: claim.id, type: claim.type },
          "A notification could not be prepared; it is tried again later, and the others in its batch go out",
        );
        settled.push(this.retryOrGiveUp(claim, "unexpected_error"));
      }
    }
    await this.settle(settled, result);

    for (const chunk of chunkByMessages(outgoing)) {
      await this.sendChunk(chunk, result);
    }
  }

  /** The events that the removal notices among these are about, and who is still kept out of them. */
  private async eventsOfRemovals(claimed: ClaimedNotification[]) {
    const removals = claimed.filter((claim) => isRemoval(claim) && eventIdOf(claim) !== null);
    if (removals.length === 0) return new Map<string, never>();
    const events = await this.prisma.event.findMany({
      where: { id: { in: [...new Set(removals.map((claim) => eventIdOf(claim)!))] } },
      select: {
        id: true,
        timezone: true,
        galleryClosesAt: true,
        bans: { where: { userId: { in: removals.map(({ userId }) => userId) } }, select: { userId: true } },
      },
    });
    return new Map(events.map((event) => [event.id, event]));
  }

  /** The recipient's next 09:00 when a push has to wait for it, or null when it may go out now. */
  private waitsUntil(
    claim: ClaimedNotification,
    devices: Device[],
    event: Pick<Event, "timezone" | "galleryClosesAt">,
  ): Date | null {
    if (!notificationDefinitionOf(claim.type).daytimeOnly) return null;
    const timezone = devices.find((device) => device.timezone)?.timezone ?? event.timezone;
    const now = new Date();
    // Only what is about the gallery's schedule is pointless once it has closed.
    if (isForOrganizers(claim) || isRemoval(claim)) return nextNoticeMorning(timezone, now);
    return galleryNoticeWaitsUntil({ timezone, galleryClosesAt: event.galleryClosesAt }, now);
  }

  /**
   * The claim as it can be sent now, or null when it is not sent in this
   * pass. Three kinds differ here. Report pushes (report-push-rounds.ts): their
   * count is taken, or they are put back or skipped, which is already written.
   * New photos (new-photos-push.ts): counted, or skipped when none are left.
   * Removed photos (removed-photos-push.ts): skipped once a later push counts them.
   */
  private async prepare(
    claim: ClaimedNotification,
    morning: Date | null,
    result: SendRunResult,
  ): Promise<ClaimedNotification | null> {
    const isAboutNewPhotos = claim.type === NotificationType.NEW_PHOTOS;
    const isAboutRemovedPhotos = claim.type === NotificationType.PHOTO_REMOVED;
    if (!isAboutNewPhotos && !isAboutRemovedPhotos && !REPORT_PUSH_TYPES.includes(claim.type)) return claim;
    if (!notificationDefinitionOf(claim.type).isData(claim.data)) return claim; // render fails it.

    if (isAboutNewPhotos) {
      const { userId } = claim;
      const eventId = eventIdOf(claim)!;
      const count = await countNewPhotos(this.prisma, { userId, eventId });
      if (count) return { ...claim, data: { eventId, ...count } };
      await this.settle([{ claim, kind: "skipped", reason: "nothing_to_see" }], result);
      return null;
    }

    if (isAboutRemovedPhotos) {
      const { userId, createdAt } = claim;
      if (!(await isCountedInLaterPush(this.prisma, { userId, eventId: eventIdOf(claim)!, createdAt }))) return claim;
      await this.settle([{ claim, kind: "skipped", reason: "counted_later" }], result);
      return null;
    }

    const prepared = await prepareReportPush(this.prisma, claim, reportPushWaitsFrom(this.configService), morning);
    if (prepared.kind === "send") return { ...claim, data: prepared.data };
    if (prepared.kind === "lost") this.recordLeaseLost({ claim, kind: "skipped", reason: null }, result);
    else result[prepared.kind]++;
    return null;
  }

  /**
   * Builds each phone's copy, once per language. Returns why not instead
   * when the stored data no longer has the type's shape (written by older
   * code) or rendering throws: the notification is then FAILED, not sent.
   */
  private render(
    claim: ClaimedNotification,
    devices: Device[],
    event: EventAsSent,
  ): Outgoing | "invalid_data" | "render_failed" {
    const definition = notificationDefinitionOf(claim.type);
    const { data } = claim;
    if (!definition.isData(data)) {
      this.logger.error(
        { event: "notification.render_failed", reason: "invalid_data", notificationId: claim.id, type: claim.type },
        "A notification's stored data no longer matches its type; it will not be sent",
      );
      return "invalid_data";
    }
    try {
      const byLocale = new Map<NotificationLocale, RenderedNotification>();
      const copyFor = (locale: NotificationLocale): RenderedNotification => {
        const cached = byLocale.get(locale);
        if (cached) return cached;
        const rendered = definition.render(data, locale, event);
        byLocale.set(locale, rendered);
        return rendered;
      };
      return {
        claim,
        devices: devices.map((device) => ({ ...device, rendered: copyFor(resolveNotificationLocale(device.locale)) })),
        channel: definition.channel,
        replaceKey: definition.replaceKey?.(data) ?? claim.id,
        ttlSeconds: ttlLeftSeconds(claim),
      };
    } catch (error) {
      this.logger.error(
        {
          err: error as Error,
          event: "notification.render_failed",
          reason: "render_failed",
          notificationId: claim.id,
          type: claim.type,
        },
        "A notification's data does not render; it will not be sent",
      );
      return "render_failed";
    }
  }

  private async sendChunk(chunk: Outgoing[], result: SendRunResult): Promise<void> {
    const messages: ExpoPushMessage[] = chunk.flatMap(({ claim, devices, channel, replaceKey, ttlSeconds }) =>
      devices.map(({ token, platform, rendered }) => ({
        to: token,
        title: rendered.title,
        body: rendered.body,
        sound: "default" as const,
        channelId: channel,
        // A report waits for someone to act; the others can wait until the phone wakes.
        ...(channel === "reports" && { priority: "high" as const }),
        ...(ttlSeconds === undefined ? {} : { ttl: ttlSeconds }),
        // Replaces the copy sent before. Not collapseId on Android: FCM keeps only 4 for a phone that is off.
        ...(platform === DevicePlatform.IOS ? { collapseId: replaceKey } : { tag: replaceKey }),
        data: { url: rendered.url, type: claim.type, notificationId: claim.id },
      })),
    );

    const leaseEnds = Math.min(...chunk.map(({ claim }) => claim.claimedUntil.getTime()));
    const answers = await this.sendMessages(messages, leaseEnds - NOTIFICATION_LEASE_MARGIN_SECONDS * 1000);

    const outcomes: Outcome[] = [];
    const credentialErrors: (PushRefusal & { platform: DevicePlatform | null })[] = [];
    let offset = 0;
    for (const { claim, devices } of chunk) {
      const own = answers.slice(offset, offset + devices.length);
      offset += devices.length;

      const unanswered = own.filter((answer) => answer.status === "request_failed");
      if (unanswered.length > 0 && !own.some((answer) => answer.status === "ok")) {
        // Expo refused or did not answer the request: nothing is known to be sent.
        const [{ reason, retryAfterSeconds }] = unanswered;
        outcomes.push(this.retryOrGiveUp(claim, reason, retryAfterSeconds));
        continue;
      }

      const invalidDeviceIds: string[] = [];
      const deliveries = devices.flatMap((device, index): Prisma.NotificationDeliveryCreateManyInput[] => {
        const ticket = own[index];
        // Only after a split request, where another part was answered: this phone misses it.
        if (ticket.status === "request_failed") return [];
        if (ticket.status === "ok") {
          return [
            {
              notificationId: claim.id,
              deviceId: device.id,
              status: NotificationDeliveryStatus.TICKETED,
              ticketId: ticket.id,
            },
          ];
        }
        const refusal = refusalOf(ticket);
        const { code } = refusal;
        if (code === EXPO_DEVICE_NOT_REGISTERED) invalidDeviceIds.push(device.id);
        if (isCredentialError(code)) credentialErrors.push({ ...refusal, platform: device.platform });
        return [
          {
            notificationId: claim.id,
            deviceId: device.id,
            status: NotificationDeliveryStatus.FAILED,
            error: code,
          },
        ];
      });
      const accepted = deliveries.filter((delivery) => delivery.status === NotificationDeliveryStatus.TICKETED).length;
      const firstError = deliveries.find((delivery) => delivery.error)?.error ?? null;
      if (accepted === 0 && deliveries.some((delivery) => delivery.error === EXPO_MESSAGE_RATE_EXCEEDED)) {
        // Too fast for a phone, not a refusal: try the notification again later.
        outcomes.push({
          ...this.retryOrGiveUp(claim, EXPO_MESSAGE_RATE_EXCEEDED),
          deliveries,
          invalidDeviceIds,
          devices: devices.length,
          accepted,
        });
        continue;
      }
      outcomes.push({
        claim,
        kind: accepted > 0 ? "sent" : "failed",
        reason: accepted > 0 ? null : firstError,
        deliveries,
        invalidDeviceIds,
        devices: devices.length,
        accepted,
      });
    }
    this.alertCredentials("ticket", credentialErrors);
    await this.settleSent(outcomes, result);
  }

  /** `settle` after a send, tried again when the database fails: unwritten, the same pushes would go out again. */
  private async settleSent(outcomes: Outcome[], result: SendRunResult): Promise<void> {
    for (const delayMs of NOTIFICATION_SETTLE_RETRY_DELAYS_MS) {
      try {
        return await this.settle(outcomes, result);
      } catch (error) {
        this.logger.warn(
          { err: error as Error, event: "notification.settle_failed", notifications: outcomes.length },
          "The result of a push request could not be written; trying again",
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    await this.settle(outcomes, result);
  }

  /**
   * Sends messages in one Expo request and answers each one in order. A 400
   * on a request of several messages is one bad message failing them all, so
   * it is split in halves until the bad one is alone; that one gets an error
   * ticket with Expo's code and the rest go out. A 429, a 5xx or no answer
   * fails the whole request, to be retried; a 429 also pauses claiming.
   * Past `deadline` nothing more is sent: the lease is about to run out, and
   * another pass will send these.
   */
  private async sendMessages(messages: ExpoPushMessage[], deadline: number): Promise<Answer[]> {
    if (Date.now() >= deadline) {
      return messages.map(() => ({ status: "request_failed", reason: "lease_expiring", retryAfterSeconds: 0 }));
    }
    try {
      return await this.expo.send(messages);
    } catch (error) {
      if (!(error instanceof ExpoPushRequestError)) throw error;
      const split = error.status === 400 && messages.length > 1;
      this.logger.warn(
        {
          err: error,
          event: ALERT_EVENTS.NOTIFICATION_EXPO_REQUEST_FAILED,
          status: error.status,
          messages: messages.length,
          ...(split ? { split: true } : {}),
        },
        split
          ? "Expo refused a push request; it is split to find the message it refused"
          : "Expo refused or did not answer a push request; the notifications in it are retried",
      );
      if (split) {
        const half = Math.ceil(messages.length / 2);
        return [
          ...(await this.sendMessages(messages.slice(0, half), deadline)),
          ...(await this.sendMessages(messages.slice(half), deadline)),
        ];
      }
      if (error.status === 400) {
        return [{ status: "error", message: error.message, details: { error: error.code ?? "http_400" } }];
      }
      const retryAfterSeconds =
        error.retryAfterSeconds === null ? 0 : Math.min(error.retryAfterSeconds, NOTIFICATION_RETRY_MAX_SECONDS);
      if (error.status === 429) {
        this.pausedUntil = Date.now() + Math.max(retryAfterSeconds, NOTIFICATION_RETRY_BASE_SECONDS) * 1000;
      }
      const failed: Answer = {
        status: "request_failed",
        reason: error.status ? `http_${error.status}` : "network",
        retryAfterSeconds,
      };
      return messages.map(() => failed);
    }
  }

  /**
   * Apple or Google refused our credentials, so every push on that platform
   * fails: one error line per request or receipt page, never per message.
   */
  private alertCredentials(
    source: "ticket" | "receipt",
    errors: (PushRefusal & { platform: DevicePlatform | null })[],
  ): void {
    if (errors.length === 0) return;
    const platforms = [...new Set(errors.map(({ platform }) => platform).filter((platform) => platform !== null))];
    this.logger.error(
      {
        event: ALERT_EVENTS.NOTIFICATION_CREDENTIALS_INVALID,
        severity: ALERT_SEVERITY.TICKET,
        source,
        ...summarize(errors),
        ...(platforms.length > 0 ? { platforms } : {}),
      },
      "Apple or Google refused our push credentials: pushes to these phones fail until they are fixed in EAS",
    );
  }

  /**
   * Back to PENDING with a backoff, or FAILED once the attempts are used up.
   * `minDelaySeconds` is Expo's Retry-After, when it sent one.
   */
  private retryOrGiveUp(claim: ClaimedNotification, reason: string, minDelaySeconds = 0): Outcome {
    if (claim.attempts >= this.maxAttempts()) return { claim, kind: "given_up", reason };
    const delaySeconds = Math.max(retryDelaySeconds(claim.attempts), minDelaySeconds);
    return { claim, kind: "retried", reason, nextAttemptAt: new Date(Date.now() + delaySeconds * 1000) };
  }

  /**
   * Writes each outcome only if this pass still holds the claim. The status
   * update is matched on the lease and runs first; a notification whose lease
   * another pass took over (count 0) gets no deliveries, deletes no phones
   * and is not counted, so a pass that overran its lease cannot record a send
   * twice. Counts and log lines follow the commit.
   */
  private async settle(outcomes: Outcome[], result: SendRunResult): Promise<void> {
    if (outcomes.length === 0) return;
    const now = new Date();
    const held = await this.prisma.$transaction(async (tx) => {
      const won: Outcome[] = [];
      for (const outcome of outcomes) {
        const { count } = await tx.notification.updateMany({
          where: { id: outcome.claim.id, claimedUntil: outcome.claim.claimedUntil },
          data: settledData(outcome, now),
        });
        if (count === 1) won.push(outcome);
      }
      const deliveries = won.flatMap((outcome) => outcome.deliveries ?? []);
      if (deliveries.length > 0) await tx.notificationDelivery.createMany({ data: deliveries });
      const invalidDeviceIds = [...new Set(won.flatMap((outcome) => outcome.invalidDeviceIds ?? []))];
      if (invalidDeviceIds.length > 0) await tx.userDevice.deleteMany({ where: { id: { in: invalidDeviceIds } } });
      return { won, invalidDeviceIds };
    });

    const won = new Set(held.won);
    for (const outcome of outcomes) {
      if (won.has(outcome)) this.record(outcome, result);
      else this.recordLeaseLost(outcome, result);
    }
    if (held.invalidDeviceIds.length > 0) {
      result.invalidatedDevices += held.invalidDeviceIds.length;
      this.logInvalidated(held.invalidDeviceIds);
    }
  }

  private record(outcome: Outcome, result: SendRunResult): void {
    const { claim } = outcome;
    switch (outcome.kind) {
      case "skipped":
        result.skipped++;
        return;
      case "retried":
        result.retried++;
        return;
      case "deferred":
        result.deferred++;
        return;
      case "given_up":
        result.givenUp++;
        this.logger.error(
          {
            event: ALERT_EVENTS.NOTIFICATION_GIVEN_UP,
            severity: ALERT_SEVERITY.TICKET,
            notificationId: claim.id,
            type: claim.type,
            attempts: claim.attempts,
            reason: outcome.reason,
          },
          "A notification ran out of attempts and will not be sent",
        );
        return;
      case "sent":
      case "failed": {
        if (outcome.kind === "sent") result.sent++;
        else result.failed++;
        if (outcome.devices === undefined) return; // Failed before any send (render_failed).
        this.logger.info(
          {
            event: outcome.kind === "sent" ? "notification.sent" : "notification.failed",
            notificationId: claim.id,
            userId: claim.userId,
            type: claim.type,
            devices: outcome.devices,
            accepted: outcome.accepted,
            ...(outcome.reason ? { error: outcome.reason } : {}),
          },
          outcome.kind === "sent" ? "Notification sent" : "Every phone refused a notification",
        );
      }
    }
  }

  private recordLeaseLost(outcome: Outcome, result: SendRunResult): void {
    result.leaseLost++;
    this.logger.warn(
      {
        event: "notification.lease_lost",
        notificationId: outcome.claim.id,
        type: outcome.claim.type,
        outcome: outcome.kind,
      },
      "Another pass took this notification over after its lease ran out; this pass wrote nothing for it",
    );
  }

  /**
   * Receipts: whether Apple or Google took each push Expo accepted. A phone
   * that uninstalled the app shows up here as DeviceNotRegistered, and is
   * dropped. Pages by ticket id, so a receipt that is not ready yet is not
   * read twice in one run.
   */
  async checkReceipts(now: Date = new Date()): Promise<ReceiptRunResult> {
    const run = await runExclusively(this.prisma, RECEIPTS_LOCK_KEY, RECEIPTS_LOCK_TIMEOUT_MS, () =>
      this.checkReceiptsNow(now),
    );
    return run.ran ? run.result : { ...emptyReceiptResult(), ranElsewhere: true };
  }

  private async checkReceiptsNow(now: Date): Promise<ReceiptRunResult> {
    const result = emptyReceiptResult();
    const createdAt = {
      lte: new Date(now.getTime() - NOTIFICATION_RECEIPT_MIN_AGE_MINUTES * 60_000),
      gte: new Date(now.getTime() - NOTIFICATION_RECEIPT_MAX_AGE_HOURS * 3_600_000),
    };
    let cursor: string | undefined;
    for (let page = 0; page < MAX_RECEIPT_PAGES_PER_RUN; page++) {
      const deliveries = await this.prisma.notificationDelivery.findMany({
        where: {
          status: NotificationDeliveryStatus.TICKETED,
          createdAt,
          ticketId: cursor ? { gt: cursor } : { not: null },
        },
        orderBy: { ticketId: "asc" },
        take: EXPO_MAX_RECEIPT_IDS_PER_REQUEST,
        select: { id: true, ticketId: true, deviceId: true, createdAt: true },
      });
      if (deliveries.length === 0) break;
      cursor = deliveries[deliveries.length - 1].ticketId ?? undefined;

      const receipts = await this.expo.getReceipts(deliveries.map((delivery) => delivery.ticketId as string));
      const delivered: string[] = [];
      const failedByCode = new Map<string, string[]>();
      const gone: { id: string; lastSeenAt: { lt: Date } }[] = [];
      const credentialErrors: (PushRefusal & { platform: null })[] = [];
      const refused: PushRefusal[] = [];
      for (const delivery of deliveries) {
        const receipt = receipts[delivery.ticketId as string];
        if (!receipt) continue;
        result.checked++;
        if (receipt.status === "ok") {
          delivered.push(delivery.id);
          continue;
        }
        const refusal = refusalOf(receipt);
        const { code } = refusal;
        failedByCode.set(code, [...(failedByCode.get(code) ?? []), delivery.id]);
        // The receipt is about the registration the ticket went to. A phone that registered the same token
        // again since (a reinstall bumps lastSeenAt on the same row) is a new registration, and stays.
        if (code === EXPO_DEVICE_NOT_REGISTERED) {
          gone.push({ id: delivery.deviceId, lastSeenAt: { lt: delivery.createdAt } });
        }
        if (isCredentialError(code)) credentialErrors.push({ ...refusal, platform: null });
        else if (code !== EXPO_DEVICE_NOT_REGISTERED && code !== EXPO_MESSAGE_RATE_EXCEEDED) refused.push(refusal);
      }
      this.alertCredentials("receipt", credentialErrors);
      if (refused.length > 0) {
        this.logger.warn(
          { event: ALERT_EVENTS.NOTIFICATION_RECEIPT_REFUSED, ...summarize(refused) },
          "Apple or Google did not take pushes that Expo had accepted; these phones miss them",
        );
      }
      // Not resent: the notification is SENT and its other phones have it, and
      // resending one phone's copy would need per-phone retries the outbox does
      // not have. Rare at our volume; the warning shows if that changes.
      const rateLimited = failedByCode.get(EXPO_MESSAGE_RATE_EXCEEDED)?.length ?? 0;
      if (rateLimited > 0) {
        result.rateLimited += rateLimited;
        this.logger.warn(
          { event: "notification.receipt.rate_limited", deliveries: rateLimited },
          "Apple or Google refused pushes sent too fast to the same phone; they are not resent",
        );
      }

      const operations: Prisma.PrismaPromise<unknown>[] = [];
      if (delivered.length > 0) {
        operations.push(
          this.prisma.notificationDelivery.updateMany({
            where: { id: { in: delivered } },
            data: { status: NotificationDeliveryStatus.DELIVERED },
          }),
        );
      }
      for (const [code, ids] of failedByCode) {
        operations.push(
          this.prisma.notificationDelivery.updateMany({
            where: { id: { in: ids } },
            data: { status: NotificationDeliveryStatus.FAILED, error: code },
          }),
        );
        result.failed += ids.length;
      }
      if (gone.length > 0) {
        operations.push(this.prisma.userDevice.deleteMany({ where: { OR: gone } }));
      }
      if (operations.length > 0) {
        const written = await this.prisma.$transaction(operations);
        if (gone.length > 0) {
          const { count } = written[written.length - 1] as Prisma.BatchPayload;
          if (count > 0) {
            result.invalidatedDevices += count;
            this.logger.info(
              {
                event: "notification.device.invalidated",
                deviceIds: [...new Set(gone.map(({ id }) => id))],
                unregistered: count,
              },
              "Expo says these phones no longer take pushes; those not registered again since the send were unregistered",
            );
          }
        }
      }
      result.delivered += delivered.length;

      if (deliveries.length < EXPO_MAX_RECEIPT_IDS_PER_REQUEST) break;
    }
    return result;
  }

  /**
   * Deletes notifications past retention, with their deliveries, and phones
   * not seen for months. One replica at a time, like receipts.
   */
  async purgeExpired(now: Date = new Date()): Promise<RetentionRunResult> {
    const run = await runExclusively(this.prisma, RETENTION_LOCK_KEY, RETENTION_LOCK_TIMEOUT_MS, () =>
      this.purgeExpiredNow(now),
    );
    return run.ran ? run.result : { notifications: 0, devices: 0, ranElsewhere: true };
  }

  private async purgeExpiredNow(now: Date): Promise<RetentionRunResult> {
    const retentionDays =
      this.configService.get<number>("notifications.retentionDays") ?? DEFAULT_NOTIFICATION_RETENTION_DAYS;
    const deviceStaleDays =
      this.configService.get<number>("notifications.deviceStaleDays") ?? DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS;
    const day = 86_400_000;
    const notifications = await this.prisma.notification.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - retentionDays * day) } },
    });
    const devices = await this.prisma.userDevice.deleteMany({
      where: { lastSeenAt: { lt: new Date(now.getTime() - deviceStaleDays * day) } },
    });
    return { notifications: notifications.count, devices: devices.count };
  }

  private logInvalidated(deviceIds: string[]): void {
    this.logger.info(
      { event: "notification.device.invalidated", deviceIds },
      "Expo says these phones no longer take pushes; they were unregistered",
    );
  }

  private maxAttempts(): number {
    return this.configService.get<number>("notifications.maxAttempts") ?? DEFAULT_NOTIFICATION_MAX_ATTEMPTS;
  }
}

/**
 * Whether the recipient must still be in the event it is about, and not be
 * suspended. Not so for account notices (the `account` channel: removals,
 * TEST), which go to anyone whose deletion has not started: MEMBER_REMOVED is
 * for someone who just left the event.
 */
const isForMembersOnly = (claim: ClaimedNotification): boolean =>
  notificationDefinitionOf(claim.type).channel !== "account";

/** Whether it tells someone what was removed: a photo of theirs, or they themselves. They may no longer be a member. */
const isRemoval = ({ type }: ClaimedNotification): boolean =>
  type === NotificationType.PHOTO_REMOVED || type === NotificationType.MEMBER_REMOVED;

/** The event a notification is about, or null when it is about none. */
const eventIdOf = (claim: ClaimedNotification): string | null => {
  const { data } = claim;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  return typeof data.eventId === "string" ? data.eventId : null;
};

/** Whether only an organizer of the event may get it: the `reports` channel is about the event's report queue. */
const isForOrganizers = (claim: ClaimedNotification): boolean =>
  notificationDefinitionOf(claim.type).channel === "reports";

/** An event being looked into, or taken down, is not named. */
const nameToShow = ({ title, underReviewAt, suspendedAt }: Pick<Event, "title" | "underReviewAt" | "suspendedAt">) =>
  underReviewAt || suspendedAt ? null : eventNameForPush(title);

const isSevenDayReminder = ({ type, data }: ClaimedNotification): boolean =>
  type === NotificationType.GALLERY_CLOSING && (data as { window?: string } | null)?.window === "7d";

/** Why an event is no longer live, as a skipped push's reason; null while it is. A closing time in the past counts. */
const whyOver = (
  claim: ClaimedNotification,
  event: Pick<
    Event,
    "suspendedAt" | "underReviewAt" | "galleryOpensAt" | "galleryClosesAt" | "galleryClosedAt" | "deactivatedAt"
  >,
): "event_suspended" | "event_ended" | "event_under_review" | "event_upcoming" | "gallery_closed" | null => {
  if (event.suspendedAt) return "event_suspended";
  const isAboutNewPhotos = claim.type === "NEW_PHOTOS";
  // Both ask for photos, which an event an organizer ended no longer takes.
  if ((claim.type === "GALLERY_OPENED" || isAboutNewPhotos) && event.deactivatedAt) return "event_ended";
  // It no longer closes in 7 days; the reminder queued when it was ended says when.
  if (isSevenDayReminder(claim) && event.deactivatedAt) return "event_ended";
  // Nobody is sent to look at an event that is being looked into.
  if (isAboutNewPhotos && event.underReviewAt) return "event_under_review";
  const state = galleryStateOf(event);
  // Its date was moved while the push waited.
  if (isAboutNewPhotos && state === GALLERY_STATES.UPCOMING) return "event_upcoming";
  return state === GALLERY_STATES.CLOSED ? "gallery_closed" : null;
};

/** The status write for an outcome. Every outcome releases the lease. */
const settledData = (outcome: Outcome, now: Date): Prisma.NotificationUpdateManyMutationInput => {
  switch (outcome.kind) {
    case "sent":
      return { status: NotificationStatus.SENT, sentAt: now, claimedUntil: null, lastError: outcome.reason };
    case "failed":
    case "given_up":
      return { status: NotificationStatus.FAILED, claimedUntil: null, lastError: outcome.reason };
    case "skipped":
      return { status: NotificationStatus.SKIPPED, claimedUntil: null, lastError: outcome.reason };
    case "retried":
      return { claimedUntil: null, lastError: outcome.reason, nextAttemptAt: outcome.nextAttemptAt };
    case "deferred":
      // Nothing was tried tonight, so the morning starts with all its attempts.
      return { claimedUntil: null, lastError: null, nextAttemptAt: outcome.nextAttemptAt, attempts: 0 };
  }
};

/** Groups outgoing notifications into Expo requests without splitting one across two. */
export const chunkByMessages = (outgoing: Outgoing[]): Outgoing[][] => {
  const chunks: Outgoing[][] = [];
  let current: Outgoing[] = [];
  let size = 0;
  for (const item of outgoing) {
    if (size + item.devices.length > EXPO_MAX_MESSAGES_PER_REQUEST && current.length > 0) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += item.devices.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
};
