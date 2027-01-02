import { createHash } from "node:crypto";
import { Prisma, Report, ReportEvidence, ReportTargetType } from "generated/prisma/client";
import { findReportsAbout } from "../own-case";

/**
 * Tells one profile picture of a person from another, as coverVersionOf does
 * for an event's cover: an account's page names the picture it is about, and
 * the object's key stays inside the API.
 */
export const pictureVersionOf = (avatarS3Key: string | null): string | null =>
  avatarS3Key && createHash("sha256").update(`picture-version|${avatarS3Key}`).digest("hex");

type ReportedPicture = Pick<ReportEvidence, "objectS3Key" | "sha256" | "subjectUserId"> | null;

/**
 * Whether the person a report is about has another profile picture now than the
 * one it keeps: removing the reported one leaves it, and nobody has looked at
 * it yet. As eventHasAnotherCover does for a cover. Null when the report isn't
 * about a person or keeps no picture, when the account is gone, and for a
 * report about the moderator who asks.
 */
export const memberHasAnotherPicture = async (
  db: Prisma.TransactionClient,
  report: Report & { evidence: ReportedPicture },
  moderatorId: string,
): Promise<boolean | null> => {
  const { reportedUserId, evidence } = report;
  if (report.targetType !== ReportTargetType.MEMBER || !reportedUserId) return null;
  // Without its key but with a hash, the picture was removed (EvidenceService.discardImages): any picture is another one.
  if (!evidence?.objectS3Key && !evidence?.sha256) return null;
  if ((await findReportsAbout(db, moderatorId, [report])).size > 0) return null;

  const profile = await db.userDetails.findUnique({
    where: { userId: reportedUserId },
    select: { avatarS3Key: true },
  });
  if (!profile) return null;
  return profile.avatarS3Key !== null && profile.avatarS3Key !== evidence.objectS3Key;
};
