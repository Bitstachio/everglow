import { createHash } from "node:crypto";
import { Prisma, Report, ReportEvidence, ReportTargetType } from "generated/prisma/client";
import { findReportsAbout } from "../own-case";

/**
 * Tells one cover of an event from another, without showing it: staff see no
 * covers, and the object's key stays inside the API. The same cover has the
 * same version on every server. The key holds a random id, so nobody can work
 * it out from here.
 */
export const coverVersionOf = (coverS3Key: string | null): string | null =>
  coverS3Key && createHash("sha256").update(`cover-version|${coverS3Key}`).digest("hex");

type ReportedCover = Pick<ReportEvidence, "objectS3Key" | "subjectUserId"> | null;

/**
 * Whether the event of a report about it has another cover now than the one
 * that was reported: removing the reported one leaves it for everyone to see,
 * and nobody has looked at it yet. Null when the report isn't about an event,
 * when the event or the evidence is gone, and for a report about the moderator
 * who asks.
 */
export const eventHasAnotherCover = async (
  db: Prisma.TransactionClient,
  report: Report & { evidence: ReportedCover },
  moderatorId: string,
): Promise<boolean | null> => {
  const { eventId, evidence } = report;
  if (report.targetType !== ReportTargetType.EVENT || !eventId || !evidence) return null;
  if ((await findReportsAbout(db, moderatorId, [report])).size > 0) return null;

  const event = await db.event.findUnique({ where: { id: eventId }, select: { coverS3Key: true } });
  if (!event) return null;
  // No key: there was no cover to report, or it was removed (EvidenceService.discardImages). Any cover is another one.
  return event.coverS3Key !== null && event.coverS3Key !== evidence.objectS3Key;
};
