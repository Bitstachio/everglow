import "server-only";
import type { WorkTransaction } from "@/features/work/database";
import type { IssueStatus, Prisma } from "@/features/work/generated/client";
import { formatIssueKey } from "@/features/work/issue-key";
import { WorkError } from "@/features/work/work-error";

const choice = { select: { id: true, name: true } } as const;
export const memberSelect = { select: { id: true, kind: true, name: true, handle: true } } as const;

/** What a row in the list or a card on the board shows. */
export const issueSummarySelect = {
  number: true,
  version: true,
  title: true,
  status: true,
  priority: true,
  updatedAt: true,
  type: choice,
  area: choice,
  project: choice,
  labels: { select: { label: choice }, orderBy: { label: { position: "asc" } } },
  assignee: memberSelect,
} satisfies Prisma.IssueSelect;

/** An issue where another one names it. */
const linkSelect = { number: true, title: true, status: true } as const;
const mentionSelect = { select: { member: memberSelect, targetIssue: { select: linkSelect } } } as const;

/** The rest of the issue's own page. */
const issueDetailsSelect = {
  ...issueSummarySelect,
  // Only the description's own: each comment brings its own.
  mentions: { where: { commentId: null }, ...mentionSelect },
  description: true,
  createdAt: true,
  createdBy: memberSelect,
  createdFor: memberSelect,
  parent: { select: linkSelect },
  subIssues: { select: issueSummarySelect, orderBy: { number: "asc" } },
  blockedBy: { select: { blockedBy: { select: linkSelect } }, orderBy: { blockedBy: { number: "asc" } } },
} satisfies Prisma.IssueSelect;

export const commentSelect = {
  id: true,
  body: true,
  version: true,
  createdAt: true,
  editedAt: true,
  author: memberSelect,
  actingFor: memberSelect,
  mentions: mentionSelect,
} satisfies Prisma.CommentSelect;

type SummaryRow = Prisma.IssueGetPayload<{ select: typeof issueSummarySelect }>;
type MentionRow = Prisma.MentionGetPayload<typeof mentionSelect>;

/** Outside this folder an issue is known by its key; its database id stays here. */
export const toIssue = <Row extends SummaryRow>({ number, labels, ...issue }: Row) => ({
  key: formatIssueKey(number),
  labels: labels.map(({ label }) => label),
  ...issue,
});

const toLink = <Row extends { number: number }>({ number, ...issue }: Row) => ({
  key: formatIssueKey(number),
  ...issue,
});

/** Who and what a text names, so a screen can turn "@sam.r" and "EV-412" into links without looking them up. */
const toMentions = (rows: MentionRow[]) => ({
  members: rows.flatMap(({ member }) => member ?? []),
  issues: rows.flatMap(({ targetIssue }) => (targetIssue ? toLink(targetIssue) : [])),
});

export const toComment = <Row extends { mentions: MentionRow[] }>({ mentions, ...comment }: Row) => ({
  ...comment,
  mentions: toMentions(mentions),
});

/** "1 of 3 done". A canceled or duplicate sub-issue will never be done, so it isn't one of the three. */
export const progressOf = (subIssues: { status: IssueStatus }[]) => {
  const counted = subIssues.filter(({ status }) => status !== "CANCELED" && status !== "DUPLICATE");
  return { done: counted.filter(({ status }) => status === "DONE").length, total: counted.length };
};

/** Everything about one issue, or null. The one place that reads it, so making, editing and opening one agree. */
export const readIssue = async (db: WorkTransaction, where: Prisma.IssueWhereUniqueInput) => {
  const row = await db.issue.findUnique({ where, select: issueDetailsSelect });
  if (!row) return null;
  const { mentions, parent, subIssues, blockedBy, ...issue } = row;
  return {
    ...toIssue(issue),
    mentions: toMentions(mentions),
    parent: parent && toLink(parent),
    subIssues: subIssues.map(toIssue),
    subIssueProgress: progressOf(subIssues),
    blockedBy: blockedBy.map((block) => toLink(block.blockedBy)),
  };
};

/** For an issue this transaction has just written or locked. */
export const requireIssue = async (tx: WorkTransaction, id: string) => {
  const issue = await readIssue(tx, { id });
  if (!issue) throw new WorkError("NOT_FOUND");
  return issue;
};

/** An issue as another one names it. */
export type IssueLink = { key: string; title: string; status: IssueStatus };

export type IssueDetails = NonNullable<Awaited<ReturnType<typeof readIssue>>>;
