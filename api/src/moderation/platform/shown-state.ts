import { AdminAuditAction, AdminAuditEntry, Prisma } from "generated/prisma/client";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { KEYSET_ORDER_BY } from "src/common/pagination/keyset-cursor";
import { findReportIdsAbout } from "../own-case";
import { findAuditAccounts } from "./audit-accounts";
import { EventLossDto } from "./dto/event-loss.dto";

type Value = Date | string | null;
type Values<T> = Record<keyof T, Value>;
/** A field that is left out was shown as empty. */
type Shown<T> = { [K in keyof T]?: Value };

/** Dates are the same when they are the same moment. */
const isSame = (one: Value, other: Value): boolean =>
  one instanceof Date && other instanceof Date ? one.getTime() === other.getTime() : one === other;

const differing = <T extends Values<T>>(current: T, other: Shown<T>): (keyof T)[] =>
  (Object.keys(current) as (keyof T)[]).filter((field) => !isSame(current[field], other[field] ?? null));

/** Whether an action that writes `wanted` would change nothing. */
export const isAlready = <T extends Values<T>>(current: T, wanted: NoInfer<T>): boolean =>
  differing(current, wanted).length === 0;

/** A staff action, and what its decision was based on. */
export interface ShownDecision<T> {
  moderatorId: string;
  /** What the own-case rule returned. It runs first: it decides whether the caller may be told anything. */
  ownCase: boolean;
  /** The values the decision depends on, as the moderator's page showed them. */
  shown: Shown<T>;
  /** The same values now. */
  current: T;
  /** What was asked, and whether it is so now. */
  asked: { action: AdminAuditAction; isSo: boolean };
  /** The entry of the staff action that made these values what they are; null unless that is certain. */
  whoChanged: (changed: (keyof T)[]) => Promise<AdminAuditEntry | null>;
}

/** The latest of these actions on a report, an event or an account. */
export const findLastAction = (
  tx: Prisma.TransactionClient,
  target: { reportId: string } | { eventId: string } | { targetUserId: string },
  actions: AdminAuditAction[],
): Promise<AdminAuditEntry | null> =>
  tx.adminAuditEntry.findFirst({ where: { ...target, action: { in: actions } }, orderBy: KEYSET_ORDER_BY });

/** What GET /admin/audit-log leaves out for them: what others did to a report about them. */
const isKeptFrom = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  { reportId, actorId }: AdminAuditEntry,
): Promise<boolean> =>
  reportId !== null && actorId !== moderatorId && (await findReportIdsAbout(tx, moderatorId)).includes(reportId);

/**
 * Holds a moderator to what their page showed (docs/moderation.md §8): an old
 * page would otherwise overwrite what another moderator did since, and say
 * that it worked.
 *
 * Run it after the own-case rule, before anything is written, and under the
 * lock that keeps `current` true until the transaction ends.
 *
 * @returns Whether the same moderator already did exactly this, so nothing is
 * left to do. A browser that loses its connection sends a request again by
 * itself, and that is no conflict.
 * @throws ChangedSinceShownException when something else is so now.
 */
export const assertAsShown = async <T extends Values<T>>(
  tx: Prisma.TransactionClient,
  { moderatorId, ownCase, shown, current, asked, whoChanged }: ShownDecision<T>,
): Promise<boolean> => {
  const changed = differing(current, shown);
  if (changed.length === 0) return false;

  const last = await whoChanged(changed);
  const byCaller = last?.actorId === moderatorId;
  if (asked.isSo && byCaller && last.action === asked.action) return true;

  // On their own case they learn that it changed, and nothing about who acted on it.
  if (!last || ownCase || (await isKeptFrom(tx, moderatorId, last))) throw new ChangedSinceShownException(null);
  const accountOf = await findAuditAccounts(tx, [last.actorId]);
  throw new ChangedSinceShownException({ at: last.createdAt, by: accountOf(last.actorId), byCaller });
};

/**
 * Refuses to dismiss a report that was filed after the page was opened: nobody
 * has read it. Fewer reports than the page showed stop nobody.
 */
export const assertNoNewerReport = (shown: Date | null, newest: Date | null): void => {
  if (newest && (!shown || newest > shown)) throw new ChangedSinceShownException(null);
};

/**
 * Refuses a decision that would now delete more for good than its page said:
 * the gallery closed since, or the last member left. Losing less is no reason
 * to stop anyone. Nobody is named, since time did it.
 */
export const assertNoMoreLost = (shown: EventLossDto, now: EventLossDto): void => {
  if (now.photos > shown.photos || (now.event && !shown.event)) throw new ChangedSinceShownException(null);
};
