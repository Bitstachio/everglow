import { AccessLevel, PlatformRole, Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";

/**
 * A platform moderator who can act. A suspended account can't reach /admin,
 * and one that is being deleted is leaving.
 */
export const WORKING_MODERATOR = {
  platformRole: PlatformRole.MODERATOR,
  suspendedAt: null,
  deletionStartedAt: null,
} satisfies Prisma.UserWhereInput;

/** What a platform moderator is about to decide. */
export interface PlatformCase {
  /** The reports it is about; only the OPEN ones count. */
  reports: Prisma.ReportWhereInput;
  /** The event, when the decision is about the event itself. */
  eventId?: string | null;
}

/**
 * Who has a stake in the case: whoever filed one of its OPEN reports or is
 * reported in it, and the event's organizers when it is about the event.
 */
const findParties = async (
  tx: Prisma.TransactionClient,
  { reports, eventId }: PlatformCase,
): Promise<Set<string | null>> => {
  const open = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, reports] },
    select: { reporterId: true, reportedUserId: true },
  });
  const organizers = eventId
    ? await tx.eventAccess.findMany({
        where: { eventId, accessLevel: AccessLevel.ORGANIZER },
        select: { userId: true },
      })
    : [];
  return new Set([
    ...open.flatMap((report) => [report.reporterId, report.reportedUserId]),
    ...organizers.map((organizer) => organizer.userId),
  ]);
};

/**
 * Refuses a moderator's decision on their own case while another moderator
 * could take it (docs/moderation.md §8). Only a WORKING_MODERATOR who is no
 * party to it either counts: when nobody is left, the case would stay open for
 * good, so the decision goes through, and the caller logs it as `ownCase`.
 *
 * Run it in the transaction that makes the decision, before its writes: they
 * close the reports this reads.
 *
 * @returns Whether the moderator is deciding their own case.
 */
export const assertNotOwnCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  decided: PlatformCase,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<boolean> => {
  const parties = await findParties(tx, decided);
  if (!parties.has(moderatorId)) return false;

  const moderators = await tx.user.findMany({ where: WORKING_MODERATOR, select: { id: true } });
  if (moderators.some((moderator) => !parties.has(moderator.id))) throw refusal();
  return true;
};

/**
 * assertNotOwnCase for a decision on the event itself: the case is its OPEN
 * reports about the event, unless the decision settles others as well.
 */
export const assertNotOwnEvent = (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  reports: Prisma.ReportWhereInput = { eventId, targetType: ReportTargetType.EVENT },
): Promise<boolean> => assertNotOwnCase(tx, moderatorId, { reports, eventId });
