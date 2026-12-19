import { AccessLevel, Prisma } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { lockForTransaction } from "src/prisma/advisory-lock";

/**
 * Makes the changes to who organizes an event take turns, until the
 * transaction ends. Account deletion takes it too, before it looks for an
 * organizer who stays.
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
 * takes no organizer away. An organizer whose account is being deleted does
 * not count among the others: they are leaving too.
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
    where: {
      eventId,
      accessLevel: AccessLevel.ORGANIZER,
      userId: { not: departingId },
      user: { deletionStartedAt: null },
    },
  });
  if (others === 0) throw new ApiException("LAST_ORGANIZER", { eventId });
};
