import { AdminAuditEntry, Event, Prisma } from "generated/prisma/client";
import { KEYSET_ORDER_BY } from "src/common/pagination/keyset-cursor";
import { EventLossDto } from "./dto/event-loss.dto";
import { closedWithTheEvent } from "./event-loss";
import { findLastAction } from "./shown-state";

/** A review as the page showed it, with what it said that ending it would delete. */
export type ShownReview = Pick<Event, "underReviewAt"> & { loss: EventLossDto };

/** The event's state as the page showed it, with what it said that a restore would delete and dismiss. */
export type ShownEventState = ShownReview & Pick<Event, "suspendedAt"> & { newestEventReportAt: Date | null };

/** The event, with its row locked until the transaction ends. Null when it is gone. */
export const lockEvent = async (tx: Prisma.TransactionClient, eventId: string): Promise<Event | null> => {
  await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
  return tx.event.findUnique({ where: { id: eventId } });
};

/**
 * When the newest report that a restore would dismiss was filed. Null without
 * one. The date and not a count: one closed and one filed leaves that the same.
 */
export const newestEventReportAt = async (db: Prisma.TransactionClient, eventId: string): Promise<Date | null> => {
  const newest = await db.report.findFirst({
    where: await closedWithTheEvent(db, eventId),
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return newest?.createdAt ?? null;
};

/**
 * Who suspended or restored the event last. One is also suspended with the
 * account that ran it alone, which leaves no entry on the event: the last one
 * then says the opposite of what is so, and nobody is named.
 */
export const whoChangedSuspension = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  suspendedAt: Date | null,
): Promise<AdminAuditEntry | null> => {
  const last = await findLastAction(tx, { eventId }, ["EVENT_SUSPENDED", "EVENT_RESTORED"]);
  return last?.action === (suspendedAt ? "EVENT_SUSPENDED" : "EVENT_RESTORED") ? last : null;
};

/** Who suspended the account or lifted its suspension last. One that a new account took over at sign-in has no entry. */
export const whoChangedAccountSuspension = async (
  tx: Prisma.TransactionClient,
  targetUserId: string,
  suspendedAt: Date | null,
): Promise<AdminAuditEntry | null> => {
  const last = await findLastAction(tx, { targetUserId }, ["ACCOUNT_SUSPENDED", "ACCOUNT_UNSUSPENDED"]);
  return last?.action === (suspendedAt ? "ACCOUNT_SUSPENDED" : "ACCOUNT_UNSUSPENDED") ? last : null;
};

/** Who ended the review the page showed. Nobody starts one: reports do. */
export const whoEndedReview = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  shown: Date | null,
  underReviewAt: Date | null,
): Promise<AdminAuditEntry | null> => {
  if (!shown || underReviewAt) return null;
  return tx.adminAuditEntry.findFirst({
    where: {
      eventId,
      createdAt: { gte: shown },
      OR: [
        { action: { in: ["EVENT_REVIEW_LIFTED", "EVENT_RESTORED"] } },
        { action: "REPORT_DISMISSED", details: { path: ["reviewLifted"], equals: true } },
      ],
    },
    orderBy: KEYSET_ORDER_BY,
  });
};
