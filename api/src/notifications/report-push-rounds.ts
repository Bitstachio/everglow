import { ConfigService } from "@nestjs/config";
import {
  NotificationDeliveryStatus,
  NotificationStatus,
  NotificationType,
  Prisma,
  PrismaClient,
  Report,
} from "generated/prisma/client";
import { severeReportsWaiting, summarizeOrganizerQueue } from "src/moderation/organizer-queue";
import { lockForTransaction } from "src/prisma/advisory-lock";
import { ClaimedNotification } from "./notification-claim";
import {
  DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
  DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
} from "./notifications.constants";

/**
 * Report pushes, grouped per organizer and event (docs/notifications.md §3,
 * "Report pushes are grouped"). The first report of a round pushes at once.
 * Later ones wait, and go out together as one push, after a wait that doubles
 * with every push of the round. A round ends when no push went out for the
 * longest wait, not when its reports are settled.
 *
 * There is no table for rounds: the outbox rows are the state. Filing a report
 * and preparing a push take turns on one lock per event, so every report is
 * either counted by the push being prepared or has a later one queued for it.
 */
export const REPORT_PUSH_TYPES: readonly NotificationType[] = [
  NotificationType.REPORT_TO_CHECK,
  // No longer queued: hidden photos are part of REPORT_TO_CHECK. Rows written before that share its rounds.
  NotificationType.PHOTO_HIDDEN,
];

/** What a report push's row keeps about its round, next to the ids. Missing on rows written before rounds. */
export interface ReportPushRound {
  /** When the first report this push is for was filed: without a waiting report from then on, it says nothing new. */
  since?: string;
  /** How many pushes of the round came before this one. */
  step?: number;
  /** The lease it is being sent under: set once it is prepared, so that later reports need another push. */
  sendingUntil?: string;
  /** Reports waiting, and photos hidden by them, when it was prepared. */
  waiting?: number;
  hiddenPhotos?: number;
  /** The 09:00 that ended the night it was sent in. Missing when it was sent during the day. */
  night?: string;
  /** Sent at night: the ids of the severe reports that waited when it was prepared, which it told about. */
  severe?: string[];
}

export interface ReportPushWaits {
  firstMinutes: number;
  maxMinutes: number;
}

/** Read for each push, so a changed setting also applies to rounds in progress. */
export const reportPushWaitsFrom = (config: ConfigService): ReportPushWaits => ({
  firstMinutes:
    config.get<number>("notifications.reportFirstWaitMinutes") ?? DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
  maxMinutes: config.get<number>("notifications.reportMaxWaitMinutes") ?? DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
});

/** How long after the round's push number `step` (0 is the first) the next one may go out. */
export const reportPushWaitMs = (step: number, { firstMinutes, maxMinutes }: ReportPushWaits): number =>
  Math.min(firstMinutes * 2 ** step, maxMinutes) * 60_000;

interface PendingPush {
  id: string;
  data: Prisma.JsonObject;
  attempts: number;
  claimedUntil: Date | null;
  nextAttemptAt: Date;
  since: Date;
  step: number;
  /** Already prepared and on its way to Expo: what it says can no longer change. */
  inFlight: boolean;
}

interface LastPush {
  at: Date;
  step: number;
}

/** The earliest the next push may follow this one. */
const nextSlotAfter = ({ at, step }: LastPush, waits: ReportPushWaits): Date =>
  new Date(at.getTime() + reportPushWaitMs(step, waits));

const lockReportPushes = (tx: Prisma.TransactionClient, eventId: string) =>
  lockForTransaction(tx, `report-pushes:${eventId}`);

const roundOf = (data: Prisma.JsonValue) => {
  const { since, step, sendingUntil } = data as ReportPushRound;
  // Without `since` the row is from before rounds, and stands for every report still waiting.
  return { since: new Date(since ?? 0), step: step ?? 0, sendingUntil };
};

const earliest = (dates: Date[]): Date => new Date(Math.min(...dates.map((date) => date.getTime())));

/** The organizer's unsent pushes about the event's reports, and the last one sent. */
const readPushes = async (
  tx: Prisma.TransactionClient,
  userId: string,
  eventId: string,
  now: Date,
): Promise<{ pending: PendingPush[]; lastSent: LastPush | null }> => {
  const ofEvent = {
    userId,
    type: { in: [...REPORT_PUSH_TYPES] },
    data: { path: ["eventId"], equals: eventId },
  } satisfies Prisma.NotificationWhereInput;
  // Unsent first: one that is marked SENT in between is then seen twice rather than not at all.
  const pending = await tx.notification.findMany({
    where: { ...ofEvent, status: NotificationStatus.PENDING },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, data: true, attempts: true, claimedUntil: true, nextAttemptAt: true },
  });
  const sent = await tx.notification.findFirst({
    where: { ...ofEvent, status: NotificationStatus.SENT, sentAt: { not: null } },
    orderBy: { sentAt: "desc" },
    select: { data: true, sentAt: true },
  });
  return {
    pending: pending.map((row) => {
      const { sendingUntil, ...round } = roundOf(row.data);
      const inFlight =
        row.claimedUntil !== null && row.claimedUntil > now && row.claimedUntil.toISOString() === sendingUntil;
      return { ...row, data: row.data as Prisma.JsonObject, ...round, inFlight };
    }),
    lastSent: sent?.sentAt ? { at: sent.sentAt, step: roundOf(sent.data).step } : null,
  };
};

/** Where a new report's push to one organizer goes: into one already waiting, or a new row. */
export type ReportPushPlan = { joined: true } | { joined: false; step: number; sendAt: Date };

/** Report and event ids, and when it was filed. */
type FiledReport = Pick<Report, "id" | "createdAt"> & { eventId: string };

/**
 * Places a report that was just filed in the rounds of these organizers, in
 * the report's transaction. The event's lock is held until that ends.
 */
export const planReportPushes = async (
  tx: Prisma.TransactionClient,
  organizerIds: string[],
  report: FiledReport,
  waits: ReportPushWaits,
): Promise<Map<string, ReportPushPlan>> => {
  await lockReportPushes(tx, report.eventId);
  const plans = new Map<string, ReportPushPlan>();
  for (const organizerId of organizerIds) plans.set(organizerId, await planReportPush(tx, organizerId, report, waits));
  return plans;
};

const planReportPush = async (
  tx: Prisma.TransactionClient,
  userId: string,
  report: FiledReport,
  waits: ReportPushWaits,
): Promise<ReportPushPlan> => {
  const now = new Date();
  const { pending, lastSent } = await readPushes(tx, userId, report.eventId, now);
  const inFlight = pending.find((push) => push.inFlight);
  const last = inFlight ? { at: now, step: inFlight.step } : lastSent;
  const nextSlot = last ? nextSlotAfter(last, waits) : now;

  const waiting = pending.find((push) => !push.inFlight);
  if (waiting) {
    const { count } = await tx.notification.updateMany({
      where: { id: waiting.id, status: NotificationStatus.PENDING },
      data: {
        data: { ...waiting.data, since: earliest([waiting.since, report.createdAt]).toISOString() },
        // A push Expo did not take yet keeps its backoff, but starts its attempts again: they are this report's too.
        ...(waiting.attempts > 0 ? { attempts: 0 } : nextSlot < waiting.nextAttemptAt && { nextAttemptAt: nextSlot }),
      },
    });
    if (count > 0) return { joined: true };
  }

  const quiet = last !== null && now.getTime() - last.at.getTime() >= waits.maxMinutes * 60_000;
  if (!last || quiet) return { joined: false, step: 0, sendAt: now };
  return { joined: false, step: last.step + 1, sendAt: nextSlot > now ? nextSlot : now };
};

/**
 * Whether a push about these severe reports goes out in the night that ends at
 * `morning`: when one of them is by someone none of whose severe reports was
 * in a push that reached this organizer tonight.
 */
const soundsAtNight = async (
  tx: Prisma.TransactionClient,
  userId: string,
  eventId: string,
  arrived: Pick<Report, "reporterId">[],
  morning: Date,
): Promise<boolean> => {
  if (arrived.length === 0) return false;
  const tonight = await tx.notification.findMany({
    where: {
      userId,
      type: { in: [...REPORT_PUSH_TYPES] },
      status: NotificationStatus.SENT,
      deliveries: { some: { status: { not: NotificationDeliveryStatus.FAILED } } },
      AND: [
        { data: { path: ["eventId"], equals: eventId } },
        { data: { path: ["night"], equals: morning.toISOString() } },
      ],
    },
    select: { data: true },
  });
  const heardOf = await tx.report.findMany({
    where: { id: { in: tonight.flatMap(({ data }) => (data as ReportPushRound).severe ?? []) } },
    select: { reporterId: true },
  });
  const heard = new Set(heardOf.map(({ reporterId }) => reporterId));
  return arrived.some(({ reporterId }) => reporterId === null || !heard.has(reporterId));
};

/** What became of a claimed report push. All but `send` are already written to its row. */
export type PreparedReportPush = { kind: "send"; data: Prisma.JsonObject } | { kind: "deferred" | "skipped" | "lost" };

/**
 * Decides, right before a claimed report push is sent, whether it still
 * should be, and counts what is waiting. It takes over the organizer's other
 * unsent pushes about the event, whose reports it counts too. Whatever it
 * decides is written under the event's lock, so a report filed meanwhile
 * never joins a push that is about to be skipped.
 *
 * `morning` is the organizer's next 09:00 when it is night where they are.
 * The push then waits for it, unless `soundsAtNight`.
 */
export const prepareReportPush = (
  prisma: Pick<PrismaClient, "$transaction">,
  claim: ClaimedNotification,
  waits: ReportPushWaits,
  morning: Date | null,
): Promise<PreparedReportPush> =>
  prisma.$transaction(async (tx) => {
    const { eventId } = claim.data as { eventId: string };
    await lockReportPushes(tx, eventId);
    const now = new Date();
    const { pending, lastSent } = await readPushes(tx, claim.userId, eventId, now);
    const own = pending.find((push) => push.id === claim.id);
    // Another push took it over: that one counts its reports.
    if (!own) return { kind: "skipped" };
    if (own.claimedUntil?.getTime() !== claim.claimedUntil.getTime()) return { kind: "lost" };

    const write = (data: Prisma.NotificationUpdateManyMutationInput) =>
      tx.notification.updateMany({ where: { id: own.id, claimedUntil: claim.claimedUntil }, data });
    const skip = async (reason: string): Promise<PreparedReportPush> => {
      await write({ status: NotificationStatus.SKIPPED, claimedUntil: null, lastError: reason });
      return { kind: "skipped" };
    };

    const inFlight = pending.find((push) => push.inFlight);
    const group = pending.filter((push) => !push.inFlight);
    const since = earliest(group.map((push) => push.since));
    let step = Math.min(...group.map((push) => push.step));

    // Checked again here: a setting may have changed, or a retried push gone out, since this one was queued.
    // A round's first push does not wait for what was sent before the round.
    const last = inFlight ? { at: now, step: inFlight.step } : lastSent;
    if (last && (step > 0 || last.at > since)) {
      step = last.step + 1;
      const sendAt = nextSlotAfter(last, waits);
      if (sendAt > now) {
        // Nothing was tried, so it costs no attempt.
        const attempts = claim.attempts - 1;
        await write({ data: { ...own.data, step }, nextAttemptAt: sendAt, claimedUntil: null, attempts });
        return { kind: "deferred" };
      }
    }

    const others = group.filter((push) => push.id !== own.id).map((push) => push.id);
    if (others.length > 0) {
      await tx.notification.updateMany({
        where: { id: { in: others }, status: NotificationStatus.PENDING },
        data: { status: NotificationStatus.SKIPPED, claimedUntil: null, lastError: "superseded" },
      });
    }

    const { waiting, arrived, hiddenPhotos } = await summarizeOrganizerQueue(tx, claim.userId, eventId, since);
    if (waiting === 0) return skip("nothing_waiting");
    if (arrived === 0) return skip("nothing_new");
    const severe = morning ? await severeReportsWaiting(tx, claim.userId, eventId) : [];
    const severeArrived = severe.filter(({ createdAt }) => createdAt >= since);
    if (morning && !(await soundsAtNight(tx, claim.userId, eventId, severeArrived, morning))) {
      // A report filed meanwhile brings it forward again, so a severe one does not wait for the morning.
      const round = { ...own.data, since: since.toISOString(), step };
      await write({ data: round, nextAttemptAt: morning, claimedUntil: null, attempts: 0 });
      return { kind: "deferred" };
    }

    const data = {
      ...own.data,
      since: since.toISOString(),
      step,
      sendingUntil: claim.claimedUntil.toISOString(),
      waiting,
      hiddenPhotos,
      ...(morning && { night: morning.toISOString(), severe: severe.map(({ id }) => id) }),
    };
    await write({ data });
    return { kind: "send", data };
  });
