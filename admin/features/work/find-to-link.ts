import "server-only";
import { z } from "zod";
import type { Actor } from "@/features/work/access";
import { withWorkDatabase } from "@/features/work/database";
import { isClosed } from "@/features/work/describe-issue";
import { parseInput } from "@/features/work/input";
import { formatIssueKey, readIssueKey, requireIssueNumber } from "@/features/work/issue-key";
import type { IssueLink } from "@/features/work/issue-shape";
import { listIssues, readSearchedNumber } from "@/features/work/list-issues";
import { isWaitingFor } from "@/features/work/relations";
import { WorkError } from "@/features/work/work-error";

/** What an issue can be to another one. */
const relationSchema = z.enum(["parent", "blocker"]);
export type Relation = z.output<typeof relationSchema>;

/** An issue that was asked for by its key and can't be chosen, and why. It has no title when it doesn't exist. */
export type Unfit = { key: string; title: string | null; reason: string };

export type FoundToLink = { issues: IssueLink[]; unfit: Unfit | null };

const MOST = 8;

/** Why this one can't be it, or null. Saving checks all of it again: this is only so that nobody has to try. */
const whyNot = async (key: string, relation: Relation, otherNumber: number) => {
  const number = requireIssueNumber(key);
  if (otherNumber === number) return "This is the issue itself.";

  return withWorkDatabase(async (db) => {
    const find = (where: { number: number }) => db.issue.findUnique({ where, select: { id: true, status: true } });
    const [issue, other] = [await find({ number }), await find({ number: otherNumber })];
    if (!issue) throw new WorkError("NOT_FOUND");
    if (!other) return null;
    // A parent waits for this issue, and this issue waits for what blocks it.
    const waits = relation === "parent" ? ([issue.id, other.id] as const) : ([other.id, issue.id] as const);
    if (await isWaitingFor(db, ...waits)) return "They would wait for each other, so neither could be finished.";
    const isShut = relation === "parent" && isClosed(other.status) && !isClosed(issue.status);
    return isShut ? "It is closed. Reopen it first to put an open issue in it." : null;
  });
};

/**
 * Issues to choose as the parent or a blocker of one. When a key was typed, that issue comes first. If it can't be
 * chosen it is named with the reason, because the next one in the list would be easily taken for it.
 */
export const findToLink = async (
  actor: Actor,
  key: string,
  input: { relation: Relation; search: string },
): Promise<FoundToLink> => {
  const relation = parseInput(z.strictObject({ relation: relationSchema, search: z.string() }), input).relation;
  const { search } = input;
  const found = (await listIssues(actor, { search, limit: MOST })).issues;
  const issues = found.map(({ key: other, title, status }) => ({ key: other, title, status }));
  const others = issues.filter((issue) => issue.key !== key);
  const number = readSearchedNumber(search);
  if (number === null) return { issues: others, unfit: null };

  const asked = formatIssueKey(number);
  const known = issues.find((issue) => issue.key === asked);
  // A bare number that no issue has can be any word of a title.
  if (!known && readIssueKey(search) === null) return { issues: others, unfit: null };
  const reason = known ? await whyNot(key, relation, number) : "There is no issue with this key.";
  if (!reason) return { issues: others, unfit: null };
  return {
    issues: issues.filter((issue) => issue !== known && issue.key !== key),
    unfit: { key: asked, title: known?.title ?? null, reason },
  };
};
