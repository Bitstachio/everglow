import { Prisma, Report, ReportEvidence, ReportReason, ReportTargetType } from "generated/prisma/client";

type ReportOnPicture = Pick<Report, "targetType" | "reason"> & {
  evidence: Pick<ReportEvidence, "objectS3Key"> | null;
};

/** The reports about a person, in every event, that keep the profile picture this one keeps. Null when it keeps none. */
export const onSamePicture = (
  { targetType, evidence }: ReportOnPicture,
  reasons: ReportReason[],
): Prisma.ReportWhereInput | null => {
  if (targetType !== ReportTargetType.MEMBER || !evidence?.objectS3Key) return null;
  return {
    targetType: ReportTargetType.MEMBER,
    reason: { in: reasons },
    evidence: { is: { objectS3Key: evidence.objectS3Key } },
  };
};

/**
 * Those a DISMISS closes in every event: the ones with the same reason, when
 * that reason is about the picture (docs/moderation.md §3).
 */
export const dismissedWithPicture = (report: ReportOnPicture): Prisma.ReportWhereInput | null =>
  report.reason === ReportReason.NUDITY_OR_SEXUAL || report.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE
    ? onSamePicture(report, [report.reason])
    : null;

/**
 * What a DISMISS may close of the other reports about the same person: those
 * that keep the same profile picture, or none. Nobody looked at another one
 * (docs/moderation.md §3).
 */
export const keepsNoOtherPicture = ({ evidence }: Pick<ReportOnPicture, "evidence">): Prisma.ReportWhereInput => ({
  NOT: { evidence: { is: { objectS3Key: { not: evidence?.objectS3Key ?? null } } } },
});
