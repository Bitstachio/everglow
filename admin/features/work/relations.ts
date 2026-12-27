import "server-only";
import type { Actor } from "@/features/work/access";
import { type ActivityEntry, recordActivity } from "@/features/work/activity";
import type { WorkTransaction } from "@/features/work/database";
import { isClosed } from "@/features/work/describe-issue";
import { requireIssueNumber } from "@/features/work/issue-key";
import type { IssueDetails } from "@/features/work/issue-shape";
import { WorkError } from "@/features/work/work-error";

/** Any number, as long as nothing else in this database locks the same one. */
const RELATIONS_LOCK = 412;

/**
 * The rules below look at several issues at once, so two people could each follow them and still break them together:
 * one closes a parent while the other reopens its last sub-issue. Changes to a status, a parent or a blocker
 * therefore go one at a time. Take it before locking any issue, or two of them could wait for each other for ever.
 */
export const lockRelations = async (tx: WorkTransaction) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${RELATIONS_LOCK}::bigint)`;
};

type RelatedKeys = { parentKey?: string | null; blockedByKeys?: string[] };

/** The database refuses these too, but not in words anyone could act on. */
const refuseItself = (ownKey: string, { parentKey, blockedByKeys = [] }: RelatedKeys) => {
  if (parentKey === ownKey || blockedByKeys.includes(ownKey)) throw new WorkError("WOULD_LOOP");
};

/** Turns the keys someone chose into columns to save. A key nobody has is a wrong value, not a missing page. */
export const findRelated = async (tx: WorkTransaction, ownKey: string | null, related: RelatedKeys) => {
  const { parentKey, blockedByKeys } = related;
  if (ownKey) refuseItself(ownKey, related);

  const find = async (field: keyof RelatedKeys, keys: string[]) => {
    const numbers = keys.map(requireIssueNumber);
    const issues = await tx.issue.findMany({ where: { number: { in: numbers } }, select: { id: true } });
    if (issues.length < numbers.length) throw new WorkError("INVALID_INPUT", { fields: [field] });
    return issues.map(({ id }) => id);
  };

  return {
    parentId: parentKey ? (await find("parentKey", [parentKey]))[0] : parentKey,
    blockedByIds: blockedByKeys && (await find("blockedByKeys", blockedByKeys)),
  };
};

/** An issue waits for its sub-issues and for what blocks it. Whether following those leads from one to the other. */
export const isWaitingFor = async (tx: WorkTransaction, id: string, otherId: string) => {
  const [found] = await tx.$queryRaw<unknown[]>`
    WITH RECURSIVE "link" ("from", "to") AS (
      SELECT "parentId", "id" FROM "Issue" WHERE "parentId" IS NOT NULL
      UNION ALL
      SELECT "issueId", "blockedById" FROM "IssueBlock"
    ), "waitsFor" ("id") AS (
      SELECT "to" FROM "link" WHERE "from" = ${id}::uuid
      UNION
      SELECT "link"."to" FROM "waitsFor" JOIN "link" ON "link"."from" = "waitsFor"."id"
    )
    SELECT 1 FROM "waitsFor" WHERE "id" = ${otherId}::uuid`;
  return found !== undefined;
};

/**
 * Issues that wait for each other could never be finished. Every new link touches this issue, so any new loop goes
 * through it.
 */
const refuseLoop = async (tx: WorkTransaction, id: string) => {
  if (await isWaitingFor(tx, id, id)) throw new WorkError("WOULD_LOOP");
};

/** A closed issue has no open sub-issue, whichever of the two is being changed. */
const refuseOpenUnderClosed = (issue: IssueDetails) => {
  if (isClosed(issue.status)) {
    if (issue.subIssues.some(({ status }) => !isClosed(status))) throw new WorkError("OPEN_SUB_ISSUES");
  } else if (issue.parent && isClosed(issue.parent.status)) {
    throw new WorkError("PARENT_CLOSED");
  }
};

/** Call it after saving a status, a parent or a blocker, in the same transaction: a refusal undoes all of it. */
export const requireSoundRelations = async (tx: WorkTransaction, id: string, issue: IssueDetails) => {
  await refuseLoop(tx, id);
  refuseOpenUnderClosed(issue);
};

type ParentNews = { actor: Actor; at: Date; before: IssueDetails | null; after: IssueDetails };

/** Tells the parent when it gains or loses a sub-issue, or when one is closed or opened again. */
export const recordOnParent = async (tx: WorkTransaction, { actor, at, before, after }: ParentNews) => {
  const data = { key: after.key, title: after.title };
  const tell = async (parentKey: string, kind: Extract<ActivityEntry, { data: { key: string } }>["kind"]) => {
    const { id } = await tx.issue.update({
      where: { number: requireIssueNumber(parentKey) },
      data: { updatedAt: at },
      select: { id: true },
    });
    await recordActivity(tx, { actor, at, issueId: id, entries: [{ kind, data }] });
  };

  if (before?.parent?.key !== after.parent?.key) {
    if (before?.parent) await tell(before.parent.key, "SUB_ISSUE_REMOVED");
    if (after.parent) await tell(after.parent.key, "SUB_ISSUE_ADDED");
  } else if (before && after.parent && isClosed(before.status) !== isClosed(after.status)) {
    await tell(after.parent.key, isClosed(after.status) ? "SUB_ISSUE_CLOSED" : "SUB_ISSUE_REOPENED");
  }
};
