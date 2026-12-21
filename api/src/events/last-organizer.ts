import { AccessLevel, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { lockForTransaction } from "src/prisma/advisory-lock";

/**
 * An organizer who can run the event. One whose account is suspended can't
 * reach it, and one whose account is being deleted is leaving, so neither
 * counts as someone who stays. Every rule about an event keeping an organizer
 * reads it from here.
 */
export const WORKING_ORGANIZER = {
  accessLevel: AccessLevel.ORGANIZER,
  user: { suspendedAt: null, deletionStartedAt: null },
} satisfies Prisma.EventAccessWhereInput;

/**
 * Makes the changes to who can run an event take turns, until the transaction
 * ends. Suspending an account and deleting one take it too, before they look
 * for an organizer who stays.
 */
export const lockOrganizers = (tx: Prisma.TransactionClient, eventId: string): Promise<void> =>
  lockForTransaction(tx, `event-organizers:${eventId}`);

/**
 * Refuses a change that would leave the event without an organizer, once
 * `departingId` no longer is one. Run it in the transaction that makes the
 * change: the per-event lock makes two such changes count one after the
 * other, so two organizers who leave, demote or remove each other at once
 * can't both pass it. Who `departingId` is now is read under that lock too:
 * someone who is no organizer, or whose membership went with a deleted event,
 * takes no organizer away. Only a WORKING_ORGANIZER counts among the others.
 *
 * A plain helper rather than a service method: ReportsService needs it, and
 * ModerationModule cannot import EventsModule without a cycle.
 */
export const assertNotLastOrganizer = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  departingId: string,
): Promise<void> => {
  await lockOrganizers(tx, eventId);
  const departing = await tx.eventAccess.findUnique({
    where: { userId_eventId: { userId: departingId, eventId } },
    select: { accessLevel: true },
  });
  if (departing?.accessLevel !== AccessLevel.ORGANIZER) return;

  const others = await tx.eventAccess.count({
    where: { ...WORKING_ORGANIZER, eventId, userId: { not: departingId } },
  });
  if (others === 0) throw new ApiException("LAST_ORGANIZER", { eventId });
};
