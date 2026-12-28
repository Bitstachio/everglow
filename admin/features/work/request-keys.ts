import "server-only";
import { z } from "zod";
import type { Actor } from "@/features/work/access";
import type { WorkTransaction } from "@/features/work/database";
import { parseInput } from "@/features/work/input";
import { formatIssueKey } from "@/features/work/issue-key";
import { WorkError } from "@/features/work/work-error";

/** A random key the browser makes for one form and sends again with every try. */
export const requestKeySchema = z.uuid();

export type RequestOptions = { requestKey?: string };

type Request = { actor: Actor; requestKey: string | undefined; fingerprint: string };

const requestId = ({ actor, requestKey }: Request) => ({
  memberId: actor.id,
  // No other field has this name, so a refusal of it can't point at one.
  key: parseInput(z.object({ requestKey: requestKeySchema }), { requestKey }).requestKey,
});

/** An agent has no form. It is told from what it writes that it calls again (agent-changes.ts). */
const hasKey = ({ actor, requestKey }: Request) => actor.kind === "PERSON" && requestKey !== undefined;

/**
 * Call it first in the transaction that makes something, and `recordRequest()` once it is made. Answers with what an
 * earlier try made, or null when this one may go on. Two tries at once wait for each other here, before the second one
 * takes a number for its issue. A try that failed leaves nothing behind, so its key is free again.
 */
export const claimRequest = async (tx: WorkTransaction, request: Request) => {
  if (!hasKey(request)) return null;
  const id = requestId(request);
  const data = { ...id, fingerprint: request.fingerprint };
  const { count } = await tx.requestKey.createMany({ data: [data], skipDuplicates: true });
  if (count) return null;

  const { fingerprint, issue, commentId } = await tx.requestKey.findUniqueOrThrow({
    where: { memberId_key: id },
    select: { fingerprint: true, commentId: true, issue: { select: { id: true, number: true } } },
  });
  // Both are saved together, so this is only for the type.
  if (!issue) throw new Error("A request key without what it made");
  // Never answered as saved: what was changed since the first try is nowhere.
  if (fingerprint !== request.fingerprint) {
    throw new WorkError("SAVED_BEFORE", { made: { issueKey: formatIssueKey(issue.number), commentId } });
  }
  return { issueId: issue.id, commentId };
};

export const recordRequest = async (
  tx: WorkTransaction,
  { issueId, commentId, ...request }: Request & { issueId: string; commentId?: string },
) => {
  if (!hasKey(request)) return;
  await tx.requestKey.update({ where: { memberId_key: requestId(request) }, data: { issueId, commentId } });
};
