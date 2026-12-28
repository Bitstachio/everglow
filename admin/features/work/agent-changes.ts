import "server-only";
import { createHash } from "node:crypto";
import { type Actor, requireWrite } from "@/features/work/access";
import { connectionSelect, whyStopped } from "@/features/work/agent-connections";
import { CHANGES_PER_HOUR } from "@/features/work/agent-rules";
import type { WorkTransaction } from "@/features/work/database";
import type { ActivityKind } from "@/features/work/generated/client";
import { formatIssueKey } from "@/features/work/issue-key";
import { WorkError } from "@/features/work/work-error";

const HOUR = 60 * 60 * 1000;

/** The same for the same content, without keeping what was written. */
export const fingerprintOf = (kind: ActivityKind, content: unknown) =>
  createHash("sha256")
    .update(JSON.stringify([kind, content]))
    .digest("hex");

/**
 * An agent that got no answer calls again, and can't be trusted to say that it is the same call. So the same content
 * through the same connection within the hour is a repeat, and the refusal names what the first call made.
 */
const refuseRepeat = async (tx: WorkTransaction, connectionId: string, fingerprint: string, since: Date) => {
  const earlier = await tx.agentChange.findFirst({
    where: { connectionId, fingerprint, createdAt: { gt: since } },
    select: { commentId: true, issue: { select: { number: true } } },
  });
  if (!earlier) return;
  const made = { issueKey: formatIssueKey(earlier.issue.number), commentId: earlier.commentId };
  throw new WorkError("ALREADY_DONE", { made });
};

const refuseTooMany = async (tx: WorkTransaction, connectionId: string, since: Date) => {
  const recent = await tx.agentChange.findMany({
    where: { connectionId, createdAt: { gt: since } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: CHANGES_PER_HOUR,
    select: { createdAt: true },
  });
  const oldest = recent[CHANGES_PER_HOUR - 1];
  if (oldest) throw new WorkError("TOO_MANY_CHANGES", { retryAt: new Date(oldest.createdAt.getTime() + HOUR) });
};

/**
 * Call it first in every transaction that changes something. A person passes. For an agent it asks the database again,
 * because the key was checked before this transaction began, and holds the connection until the change is saved. Changes
 * through one connection therefore go one at a time, on however many servers, and a revoked one makes no new change.
 */
export const requireMayChange = async (tx: WorkTransaction, actor: Actor, fingerprint?: string) => {
  if (actor.kind !== "AGENT") return;
  const { connectionId, id: agentId, actingForId: personId } = actor;

  await tx.$queryRaw`SELECT 1 FROM "AgentConnection" WHERE "id" = ${connectionId}::uuid FOR NO KEY UPDATE`;
  const connection = await tx.agentConnection.findUnique({
    where: { id: connectionId, agentId, personId },
    select: { ...connectionSelect, canWrite: true },
  });
  if (!connection) throw new WorkError("KEY_UNKNOWN");
  const stopped = whyStopped(connection);
  if (stopped) throw new WorkError(stopped);
  requireWrite({ ...actor, canWrite: connection.canWrite });

  const since = new Date(Date.now() - HOUR);
  // Before the limit: whoever repeats the last change they could make still learns that it worked.
  if (fingerprint) await refuseRepeat(tx, connectionId, fingerprint, since);
  await refuseTooMany(tx, connectionId, since);
};

type AgentChange = {
  actor: Actor;
  at: Date;
  issueId: string;
  kind: ActivityKind;
  commentId?: string;
  fingerprint?: string;
};

/** Counts one change of an agent, however many entries it adds to the activity. Call it once, where the change is made. */
export const recordAgentChange = async (tx: WorkTransaction, { actor, at, ...change }: AgentChange) => {
  if (actor.kind !== "AGENT") return;
  await tx.agentChange.create({ data: { ...change, connectionId: actor.connectionId, createdAt: at } });
};
