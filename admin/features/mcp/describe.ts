import "server-only";
import { branchNameOf } from "@/features/work/branch-name";
import type { listComments } from "@/features/work/comments";
import { issueHref } from "@/features/work/describe-issue";
import type { IssueDetails } from "@/features/work/issue-shape";
import type { IssueSummary } from "@/features/work/list-issues";
import { getEnv } from "@/lib/env";

/** Characters of a description in one answer, and of comments. Together well under what Claude Code takes in at once. */
export const DESCRIPTION_PART = 10_000;
export const COMMENTS_PART = 15_000;

/** Nobody splits an issue this far. If someone does, the answer says that there are more. */
const SUB_ISSUES_SHOWN = 50;

const nameOf = (thing: { name: string } | null) => thing?.name ?? null;
const handleOf = (member: { handle: string } | null) => member?.handle ?? null;

export const describeLink = ({ key, status, title }: { key: string; status: string; title: string }) => ({
  key,
  status,
  untrustedText: { title },
});

/** What an issue is set to, without its text. */
export const describeFields = (issue: Omit<IssueSummary, "subIssueProgress">) => ({
  key: issue.key,
  status: issue.status,
  priority: issue.priority,
  type: issue.type.name,
  area: issue.area.name,
  project: nameOf(issue.project),
  labels: issue.labels.map(({ name }) => name),
  assignee: handleOf(issue.assignee),
  updatedAt: issue.updatedAt,
});

/** A row in a list: no description, because twenty of them would fill the agent's memory. */
export const describeSummary = (issue: IssueSummary) => ({
  ...describeFields(issue),
  ...(issue.subIssueProgress.total > 0 && { subIssues: issue.subIssueProgress }),
  untrustedText: { title: issue.title },
});

export const urlOf = (key: string) => new URL(issueHref(key), getEnv().APP_BASE_URL).toString();

/** Never ends in the middle of a character, such as an emoji, that takes two places. */
const cut = (text: string, from: number) => {
  const part = text.slice(from, from + DESCRIPTION_PART);
  return /[\uD800-\uDBFF]$/.test(part) ? part.slice(0, -1) : part;
};

export const describeIssue = (issue: IssueDetails, descriptionFrom = 0) => {
  const description = cut(issue.description, descriptionFrom);
  const end = descriptionFrom + description.length;
  const isCut = descriptionFrom > 0 || end < issue.description.length;

  return {
    ...describeFields(issue),
    version: issue.version,
    url: urlOf(issue.key),
    branch: branchNameOf(issue),
    createdAt: issue.createdAt,
    createdBy: handleOf(issue.createdBy),
    ...(issue.createdFor && { createdFor: issue.createdFor.handle }),
    parent: issue.parent && describeLink(issue.parent),
    blockedBy: issue.blockedBy.map(describeLink),
    subIssues: issue.subIssues.slice(0, SUB_ISSUES_SHOWN).map((subIssue) => ({
      ...describeLink(subIssue),
      assignee: handleOf(subIssue.assignee),
    })),
    ...(issue.subIssues.length > SUB_ISSUES_SHOWN && { subIssuesNotShown: issue.subIssues.length - SUB_ISSUES_SHOWN }),
    untrustedText: { title: issue.title, description },
    ...(isCut && {
      descriptionPart: {
        from: descriptionFrom,
        of: issue.description.length,
        next: end < issue.description.length ? end : null,
      },
    }),
  };
};

type Comment = Awaited<ReturnType<typeof listComments>>["comments"][number];

export const describeComment = ({ id, author, actingFor, createdAt, editedAt, body }: Comment) => ({
  id,
  by: author.handle,
  ...(actingFor && { for: actingFor.handle }),
  at: createdAt,
  ...(editedAt && { editedAt }),
  untrustedText: { body },
});

/** How many of these comments fit in one answer. Always one: a whole comment is short enough by itself. */
export const countFitting = (comments: Comment[]) => {
  let size = 0;
  const tooMany = comments.findIndex(({ body }) => (size += body.length) > COMMENTS_PART);
  return tooMany === -1 ? comments.length : Math.max(1, tooMany);
};
