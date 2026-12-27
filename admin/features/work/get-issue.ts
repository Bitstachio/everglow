import "server-only";
import type { Actor } from "@/features/work/access";
import { withWorkDatabase } from "@/features/work/database";
import { requireIssueNumber } from "@/features/work/issue-key";
import { readIssue } from "@/features/work/issue-shape";
import { WorkError } from "@/features/work/work-error";

/** Everyone who can use the tracker can read every issue. */
export const getIssue = async (_actor: Actor, key: string) => {
  const number = requireIssueNumber(key);
  const issue = await withWorkDatabase((db) => readIssue(db, { number }));
  if (!issue) throw new WorkError("NOT_FOUND");
  return issue;
};
