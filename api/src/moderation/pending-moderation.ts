import { Event, Prisma, ReportStatus } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";

/** Why an event must stay until the platform or its organizers have decided. */
export type PendingModeration = "EVENT_UNDER_REVIEW" | "EVENT_HAS_OPEN_REPORTS";

/**
 * Locks the event row and says whether moderation still needs it: it is under
 * review, or any report about it, its photos or its members is OPEN
 * (docs/moderation.md §7). Null when it may go.
 *
 * Call it inside the transaction that deletes the event, before the delete.
 * Filing a report takes a key-share lock on the event row (the foreign key),
 * which conflicts with this one: a report filed in between either commits
 * first and is counted, or waits until the delete has decided.
 */
export const lockPendingModeration = async (
  tx: Prisma.TransactionClient,
  eventId: string,
): Promise<PendingModeration | null> => {
  const [event] = await tx.$queryRaw<{ underReviewAt: Date | null }[]>`
    SELECT "underReviewAt" FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
  if (!event) return null;
  if (event.underReviewAt) return "EVENT_UNDER_REVIEW";

  const openReports = await tx.report.count({ where: { eventId, status: ReportStatus.OPEN } });
  return openReports > 0 ? "EVENT_HAS_OPEN_REPORTS" : null;
};

type EventState = Pick<Event, "suspendedAt" | "underReviewAt">;
type LockedEventState = Pick<
  Event,
  "suspendedAt" | "underReviewAt" | "galleryOpensAt" | "galleryClosesAt" | "galleryClosedAt" | "deactivatedAt"
>;

/** Refuses what waits for the platform's decision in an event it suspended or is reviewing (docs/moderation.md §7, §8). */
export const assertNotHeldByPlatform = (event: EventState): void => {
  if (event.suspendedAt) throw new ApiException("EVENT_SUSPENDED");
  if (event.underReviewAt) throw new ApiException("EVENT_UNDER_REVIEW");
};

/** An event the platform does not hold: the database's side of assertNotHeldByPlatform. */
export const NOT_HELD_BY_PLATFORM = { suspendedAt: null, underReviewAt: null } satisfies Prisma.EventWhereInput;

/**
 * Whether the platform holds the event, or it was ended or has closed, read
 * with its row locked until the transaction ends: a suspension, review, end or
 * close either came first and is seen here, or waits until the caller is done. The lock is shared, so
 * callers don't wait for each other. Null when the event is gone.
 */
export const lockEventState = async (
  tx: Prisma.TransactionClient,
  eventId: string,
): Promise<LockedEventState | null> => {
  const [event] = await tx.$queryRaw<LockedEventState[]>`
    SELECT "suspendedAt", "underReviewAt", "galleryOpensAt", "galleryClosesAt", "galleryClosedAt", "deactivatedAt"
    FROM "Event" WHERE "id" = ${eventId}::uuid FOR SHARE`;
  return event ?? null;
};
