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

/** Those a REMOVE_PHOTO closes in every event: the nudity ones, and the intimate-image ones when it is the verdict on one. */
export const removedWithPicture = (report: ReportOnPicture): Prisma.ReportWhereInput | null =>
  onSamePicture(report, [
    ReportReason.NUDITY_OR_SEXUAL,
    ...(report.reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE ? [report.reason] : []),
  ]);

/** The intimate-image reports on this very cover, which its removal closes: the event's others may be about its text, or a later cover. */
export const onSameCover = (eventId: string | null, coverS3Key: string): Prisma.ReportWhereInput => ({
  eventId,
  targetType: ReportTargetType.EVENT,
  reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
  evidence: { is: { objectS3Key: coverS3Key } },
});

/**
 * Reports on a photo that is gone have lost their photoId; their snapshots
 * still name the object, which is how they are found together. Null while the
 * photo is there, or when nothing names it.
 */
export const onDeletedPhoto = ({
  targetType,
  photoId,
  evidence,
}: Pick<Report, "targetType" | "photoId"> & Pick<ReportOnPicture, "evidence">): Prisma.ReportWhereInput | null =>
  targetType === ReportTargetType.PHOTO && !photoId && evidence?.objectS3Key
    ? { evidence: { is: { objectS3Key: evidence.objectS3Key } } }
    : null;
