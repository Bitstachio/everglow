import "server-only";
import type { Actor } from "@/features/work/access";
import type { WorkTransaction } from "@/features/work/database";

type Named = { id: string; name: string };
type IssueName = { key: string; title: string };

/** One field, before and after. Several fields saved together make several entries with the same time. */
export type FieldChange =
  | { field: "title" | "status" | "priority"; from: string; to: string }
  | { field: "type" | "area"; from: Named; to: Named }
  | { field: "project" | "assignee"; from: Named | null; to: Named | null }
  | { field: "labels"; from: Named[]; to: Named[] }
  | { field: "parent"; from: IssueName | null; to: IssueName | null }
  | { field: "blockedBy"; from: IssueName[]; to: IssueName[] }
  /** Only the old text: the new one is on the issue, or in the next entry like this. */
  | { field: "description"; from: string };

/** What each kind of entry holds in its `data` column. A new kind needs no new column. */
export type ActivityEntry =
  | { kind: "CREATED"; data: Record<string, never> }
  | { kind: "CHANGED"; data: FieldChange }
  /** Never what the comment said: deleting one has to take its text away. */
  | { kind: "COMMENTED" | "COMMENT_EDITED" | "COMMENT_DELETED"; data: { commentId: string } }
  /** On the parent, about the sub-issue. */
  | { kind: "SUB_ISSUE_ADDED" | "SUB_ISSUE_REMOVED" | "SUB_ISSUE_CLOSED" | "SUB_ISSUE_REOPENED"; data: IssueName };

type ActivityOptions = { actor: Actor; at: Date; issueId: string; entries: ActivityEntry[] };

/** Call it in the transaction that makes the change, so neither is ever saved without the other. */
export const recordActivity = async (tx: WorkTransaction, { actor, at, issueId, entries }: ActivityOptions) => {
  await tx.activity.createMany({
    data: entries.map((entry) => ({ ...entry, issueId, ...madeBy(actor), createdAt: at })),
  });
};

/** Who did it, and for whom when it was an agent. */
export const madeBy = (actor: Actor) => ({
  actorId: actor.id,
  actingForId: actor.kind === "AGENT" ? actor.actingForId : null,
});
