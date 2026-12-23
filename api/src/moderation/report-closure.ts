import {
  Prisma,
  PrismaClient,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { organizersKey } from "src/events/last-organizer";
import { lockAllForTransaction, lockForTransaction } from "src/prisma/advisory-lock";
import { PLATFORM_ONLY_REPORT_REASONS, SEVERE_REPORT_REASONS } from "./moderation.constants";
import { keepModeratorReports } from "./moderator-reports";
import { EscalatedReport, escalateToPlatform } from "./report-escalation";

/** Who closes reports as a side effect of a delete, and in which capacity. */
export interface ReportCloser {
  id: string;
  role: ReportActorRole;
}

/** What a delete did to the OPEN reports on what it deleted. */
export interface DeletedTargetReports {
  closed: number;
  /** Reports that stay OPEN and moved to the platform: log them once the transaction has committed. */
  escalated: EscalatedReport[];
}

type OpenReport = {
  id: string;
  photoId: string | null;
  queue: ReportQueue;
  reason: ReportReason;
  reporterId: string | null;
  reportedUserId: string | null;
};

/** A report whose event is gone has no id to lock on; those few share one lock. */
const eventReportsKey = (eventId: string | null): string => `event-reports:${eventId ?? "gone"}`;

/**
 * Makes the requests that settle an event's reports take turns. Each writes
 * several report rows, so two at once could each hold a row the other needs,
 * and Postgres would end one of them with a deadlock. Take it before the first
 * row the transaction locks or writes, and after assertNotLastOrganizer when
 * both run. The one order everywhere: organizers, reports, then rows.
 */
export const lockEventReports = async (tx: Prisma.TransactionClient, eventId: string | null): Promise<void> => {
  await lockForTransaction(tx, eventReportsKey(eventId));
};

/**
 * The OPEN reports about the event itself that suspending or restoring it
 * settles. Not the intimate-image ones: each asks for one image, the cover, to
 * be removed within 48 hours, and upholding it removes every identical photo
 * in other events for good. Nor the child-safety ones, which may have to be
 * reported to the authorities (NOT_CHILD_SAFETY). Only a verdict on the report
 * decides those, not a suspension for something else.
 */
export const settledWithTheEvent = (eventId: string): Prisma.ReportWhereInput => ({
  eventId,
  targetType: ReportTargetType.EVENT,
  status: ReportStatus.OPEN,
  reason: { notIn: [...PLATFORM_ONLY_REPORT_REASONS] },
});

/**
 * The events whose OPEN reports match, for a change that settles reports in
 * several events to lock (lockEvents).
 */
export const findReportedEventIds = async (
  tx: Prisma.TransactionClient,
  reports: Prisma.ReportWhereInput,
): Promise<Array<string | null>> => {
  const found = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, reports] },
    distinct: ["eventId"],
    select: { eventId: true },
  });
  return found.map((report) => report.eventId);
};

/**
 * Both locks for a change that touches several events at once, such as one to
 * an account. Take them before the first row it locks or writes. They are
 * always taken in one order, so two such changes never wait for each other.
 */
export const lockEvents = async (
  tx: Prisma.TransactionClient,
  eventIds: { organizers?: string[]; reports: Array<string | null> },
): Promise<void> => {
  const organizers = new Set<string | null>(eventIds.organizers ?? []);
  const reports = new Set(eventIds.reports);
  const keys = [...new Set([...organizers, ...reports])]
    .sort()
    .flatMap((eventId) => [
      ...(eventId && organizers.has(eventId) ? [organizersKey(eventId)] : []),
      ...(reports.has(eventId) ? [eventReportsKey(eventId)] : []),
    ]);
  await lockAllForTransaction(tx, keys);
};

/**
 * Writes the reports that match, except those another request is settling
 * right now: their rows are locked, and this skips them instead of waiting.
 * For the hourly check, which writes the reports of many events at once and
 * would otherwise deadlock with a verdict on several of them. One it skipped
 * that is still OPEN comes round again with the next run.
 */
export const writeFreeReports = async <T>(
  prisma: Pick<PrismaClient, "$transaction">,
  reports: Prisma.ReportWhereInput,
  write: (tx: Prisma.TransactionClient, reportIds: string[]) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    const found = await tx.report.findMany({ where: reports, select: { id: true } });
    if (found.length === 0) return write(tx, []);
    const free = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Report" WHERE "id" = ANY(${found.map((report) => report.id)}::uuid[]) FOR UPDATE SKIP LOCKED`;
    return write(
      tx,
      free.map((report) => report.id),
    );
  });

const isSevere = (report: Pick<OpenReport, "reason">): boolean => SEVERE_REPORT_REASONS.includes(report.reason);

/**
 * Settles the OPEN reports on photos that are being deleted. Run it in the
 * same transaction as the delete, before it: afterwards the reports' photoId
 * is SET NULL and nothing finds them by photo any more.
 *
 * Per photo (docs/moderation.md §3):
 *
 * - The platform deleting it, or an organizer who may close every OPEN report
 *   on it (none is with the platform, filed by them, or about them), has
 *   judged it: they close as ACTIONED, PHOTO_REMOVED. Child-safety reports
 *   stay OPEN, each for its own verdict (NOT_CHILD_SAFETY).
 * - Any other delete is not a verdict. Reports that aren't severe and are
 *   still with the organizers close as TARGET_GONE, PHOTO_DELETED. The rest
 *   stay OPEN and move to the platform (TARGET_DELETED), to be judged on their
 *   evidence: deleting a photo doesn't make a serious report go away.
 * - Whoever deletes it, reports about a moderator stay OPEN, and move to the
 *   platform if they aren't there yet (keepModeratorReports).
 */
export const closeReportsOnDeletedPhotos = async (
  tx: Prisma.TransactionClient,
  photoIds: string[],
  closer: ReportCloser,
): Promise<DeletedTargetReports> => {
  if (photoIds.length === 0) return { closed: 0, escalated: [] };

  const { settled, moved } = await keepModeratorReports(tx, { photoId: { in: photoIds }, status: ReportStatus.OPEN });
  const open: OpenReport[] = await tx.report.findMany({
    where: settled,
    select: { id: true, photoId: true, queue: true, reason: true, reporterId: true, reportedUserId: true },
  });
  if (open.length === 0) return { closed: 0, escalated: moved };

  const byPhoto = new Map<string, OpenReport[]>();
  for (const report of open) byPhoto.set(report.photoId!, [...(byPhoto.get(report.photoId!) ?? []), report]);

  const removed: string[] = [];
  const gone: string[] = [];
  const toPlatform: string[] = [];
  for (const reports of byPhoto.values()) {
    if (judges(closer, reports)) {
      removed.push(...reports.filter((report) => report.reason !== ReportReason.CHILD_SAFETY).map(({ id }) => id));
      continue;
    }
    for (const report of reports) {
      if (report.queue === ReportQueue.ORGANIZERS && !isSevere(report)) gone.push(report.id);
      else toPlatform.push(report.id);
    }
  }

  const resolvedAt = new Date();
  const closedBy = { closedByRole: closer.role, resolvedById: closer.id, resolvedAt };
  const [actioned, targetGone] = await Promise.all([
    removed.length > 0
      ? tx.report.updateMany({
          where: { id: { in: removed }, status: ReportStatus.OPEN },
          data: { status: ReportStatus.ACTIONED, closedReason: ReportClosedReason.PHOTO_REMOVED, ...closedBy },
        })
      : { count: 0 },
    gone.length > 0
      ? tx.report.updateMany({
          where: { id: { in: gone }, status: ReportStatus.OPEN },
          data: { status: ReportStatus.TARGET_GONE, closedReason: ReportClosedReason.PHOTO_DELETED, ...closedBy },
        })
      : { count: 0 },
  ]);
  const escalated = await escalateToPlatform(tx, toPlatform, ReportEscalation.TARGET_DELETED);

  return { closed: actioned.count + targetGone.count, escalated: [...moved, ...escalated] };
};

/** Whether this delete is a verdict on every OPEN report about the photo. */
const judges = (closer: ReportCloser, reports: OpenReport[]): boolean => {
  if (closer.role === ReportActorRole.PLATFORM) return true;
  if (closer.role !== ReportActorRole.ORGANIZER) return false;
  return reports.every(
    (report) =>
      report.queue === ReportQueue.ORGANIZERS && report.reporterId !== closer.id && report.reportedUserId !== closer.id,
  );
};

/**
 * Settles the OPEN member reports about an account that is being deleted:
 * there is nobody left to remove. Those that aren't severe close as
 * TARGET_GONE, ACCOUNT_DELETED; severe ones stay OPEN and move to the
 * platform (TARGET_DELETED). Run it in the account-deletion transaction,
 * before the user row goes and reportedUserId is SET NULL.
 */
export const closeMemberReportsOnDeletedAccount = async (
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<DeletedTargetReports> => {
  const memberReports = { reportedUserId: userId, targetType: ReportTargetType.MEMBER, status: ReportStatus.OPEN };

  const { count } = await tx.report.updateMany({
    where: { ...memberReports, reason: { notIn: [...SEVERE_REPORT_REASONS] } },
    data: {
      status: ReportStatus.TARGET_GONE,
      closedReason: ReportClosedReason.ACCOUNT_DELETED,
      closedByRole: ReportActorRole.SYSTEM,
      resolvedAt: new Date(),
    },
  });

  const severe = await tx.report.findMany({
    where: { ...memberReports, queue: ReportQueue.ORGANIZERS },
    select: { id: true },
  });
  const escalated = await escalateToPlatform(
    tx,
    severe.map((report) => report.id),
    ReportEscalation.TARGET_DELETED,
  );

  return { closed: count, escalated };
};
