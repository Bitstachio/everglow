import {
  Prisma,
  Report,
  ReportActorRole,
  ReportClosedReason,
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
 * The status to show for one of these reports. A replaced report isn't an
 * outcome of its own: it has the status of the one that took its place, which
 * was filed the moment it closed.
 */
export const statusWithReplacement = (report: Report, reports: Report[]): ReportStatus => {
  if (report.closedReason !== ReportClosedReason.REPLACED) return report.status;
  const next = reports.find(
    (other) =>
      reasonsReplacedBy(other.reason).includes(report.reason) &&
      other.createdAt.getTime() === report.resolvedAt?.getTime() &&
      other.reporterId === report.reporterId &&
      other.targetType === report.targetType &&
      other.eventId === report.eventId &&
      other.photoId === report.photoId &&
      (other.targetType !== ReportTargetType.MEMBER || other.reportedUserId === report.reportedUserId),
  );
  return next ? statusWithReplacement(next, reports) : report.status;
};
