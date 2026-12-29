import {
  Prisma,
  Report,
  ReportActorRole,
  ReportClosedReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { PLATFORM_ONLY_REPORT_REASONS } from "./moderation.constants";

/**
 * The reasons of an OPEN report that one for `reason` takes the place of, when
 * the same person files it about the same thing (docs/moderation.md §2). A
 * child-safety report is never replaced: it closes only by its own verdict.
 */
export const reasonsReplacedBy = (reason: ReportReason): ReportReason[] => {
  if (!PLATFORM_ONLY_REPORT_REASONS.includes(reason)) return [];
  return Object.values(ReportReason).filter(
    (other) =>
      other !== ReportReason.CHILD_SAFETY &&
      (reason === ReportReason.CHILD_SAFETY || !PLATFORM_ONLY_REPORT_REASONS.includes(other)),
  );
};

/**
 * Closes the OPEN report that one for `reason` takes the place of, and returns
 * it. Run it in the transaction that files the new one, just before the
 * insert: only one of the two may be OPEN. It writes a report's row, so
 * lockEventReports comes before it.
 */
export const closeReplacedReport = async (
  tx: Prisma.TransactionClient,
  callersReports: Prisma.ReportWhereInput,
  reason: ReportReason,
): Promise<Report | null> => {
  const [replaced] = await tx.report.updateManyAndReturn({
    where: { ...callersReports, status: ReportStatus.OPEN, reason: { in: reasonsReplacedBy(reason) } },
    data: {
      status: ReportStatus.TARGET_GONE,
      closedReason: ReportClosedReason.REPLACED,
      closedByRole: ReportActorRole.SYSTEM,
      resolvedAt: new Date(),
      // Read-only for the organizers from here on, like any report with the platform.
      queue: ReportQueue.PLATFORM,
    },
  });
  return replaced ?? null;
};

/** The new report is also about everyone who organized the event since the first one was filed. */
export const keepFormerOrganizers = async (
  tx: Prisma.TransactionClient,
  replacedId: string,
  reportId: string,
): Promise<void> => {
  await tx.$executeRaw`
    INSERT INTO "ReportFormerOrganizer" ("reportId", "userId")
    SELECT ${reportId}::uuid, "userId" FROM "ReportFormerOrganizer" WHERE "reportId" = ${replacedId}::uuid`;
};

/** Every report but the replaced ones. Spelled out: `not` alone would drop those with no closedReason. */
export const NOT_REPLACED = {
  OR: [{ closedReason: null }, { closedReason: { not: ReportClosedReason.REPLACED } }],
} satisfies Prisma.ReportWhereInput;

/**
 * These reports as the people they are not for may see them: a replaced report
 * isn't an outcome of its own, so it reads as one that is with the platform. It
 * is OPEN until the report that took its place is decided, and then has that
 * one's outcome. The two are matched by time: one was filed the moment the
 * other closed.
 */
export const withReplacementOutcome = async <T extends Report>(
  db: Prisma.TransactionClient,
  reports: T[],
): Promise<T[]> => {
  const replaced = reports.filter(({ closedReason }) => closedReason === ReportClosedReason.REPLACED);
  if (replaced.length === 0) return reports;

  const pairs = await Promise.all(
    replaced.map(async ({ id, reason, resolvedAt, reporterId, targetType, eventId, photoId, reportedUserId }) => {
      const next = await db.report.findFirst({
        where: {
          createdAt: resolvedAt!,
          reason: { in: Object.values(ReportReason).filter((other) => reasonsReplacedBy(other).includes(reason)) },
          reporterId,
          targetType,
          eventId,
          photoId,
          ...(targetType === ReportTargetType.MEMBER && { reportedUserId }),
        },
      });
      // A replacement may have been replaced itself.
      return [id, next && (await withReplacementOutcome(db, [next]))[0]] as const;
    }),
  );
  const shown = new Map(pairs);
  return reports.map((report) => {
    const next = shown.get(report.id);
    return next ? { ...report, status: next.status, resolvedAt: next.resolvedAt } : report;
  });
};
