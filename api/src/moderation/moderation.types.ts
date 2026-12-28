import { Event, EventAccess, Prisma } from "generated/prisma/client";
import { userWithDetailsInclude } from "src/users/users.types";

/**
 * What `PhotoVisibilityService` needs to know about a photo's event: the
 * caller's membership (organizers are exempt from every filter) and the member
 * count (the hide threshold depends on it). Load the event with this include
 * and both arrive with the row, so visibility costs no extra event query.
 * Only for one event: for a list, the database counts the members of every
 * event there is, so the list adds both itself (EventsController).
 */
export const eventForPhotoVisibilityInclude = (callerId: string) =>
  ({
    eventAccesses: { where: { userId: callerId } },
    _count: { select: { eventAccesses: true } },
  }) as const;

export type EventForPhotoVisibility = Event & {
  eventAccesses: Pick<EventAccess, "accessLevel">[];
  _count: { eventAccesses: number };
};

/**
 * Relation filter for `User.blocksReceived`: the block the caller holds against
 * that user, if any. One direction only, on purpose: it must never reveal who
 * has blocked the caller.
 */
export const blockByCallerArgs = (callerId: string) =>
  ({
    where: { blockerId: callerId },
    select: { id: true },
  }) as const;

export const blockWithBlockedUserInclude = {
  blocked: { include: userWithDetailsInclude },
} as const;

export type BlockWithBlockedUser = Prisma.UserBlockGetPayload<{
  include: typeof blockWithBlockedUserInclude;
}>;
