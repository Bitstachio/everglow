import type { BadgeTone } from "@/components/ui/badge";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { firstPage, type ListPage, writePage } from "@/lib/list-page";

/** Where the work starts first. The board has its columns in the order of the work instead. */
export const STATUSES_BY_URGENCY = [
  "IN_REVIEW",
  "IN_PROGRESS",
  "TODO",
  "BACKLOG",
  "DONE",
  "CANCELED",
  "DUPLICATE",
] as const satisfies IssueStatus[];

const CLOSED: IssueStatus[] = ["DONE", "CANCELED", "DUPLICATE"];

export const isClosed = (status: IssueStatus) => CLOSED.includes(status);

export const statusLabels: Record<IssueStatus, string> = {
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In Progress",
  IN_REVIEW: "In Review",
  DONE: "Done",
  CANCELED: "Canceled",
  DUPLICATE: "Duplicate",
};

/** "EV-12 Fix the upload", as a dialog names the issue it is about. */
export const nameIssue = ({ key, title }: { key: string; title: string }) => `${key} ${title}`;

export const statusTones: Record<IssueStatus, BadgeTone> = {
  BACKLOG: "gray",
  TODO: "gray",
  IN_PROGRESS: "amber",
  IN_REVIEW: "blue",
  DONE: "green",
  CANCELED: "gray",
  DUPLICATE: "gray",
};

export const priorityLabels: Record<IssuePriority, string> = {
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
  NONE: "No Priority",
};

export const issueHref = (key: string) => `/issues/${key}`;

const pageHref = (path: string, page: ListPage) => {
  const params = new URLSearchParams();
  writePage(params, page);
  return params.size ? `${path}?${params}` : path;
};

/** The form for a new issue, as a part of another one or by itself. */
export const newIssueHref = (parentKey?: string) => `/issues/new${parentKey ? `?parent=${parentKey}` : ""}`;

/** A page of an issue's comments, with the comments in view. */
export const commentsHref = (key: string, page = firstPage) => `${pageHref(issueHref(key), page)}#comments`;

export const activityHref = (key: string, page = firstPage) => pageHref(`${issueHref(key)}/activity`, page);

/** "1 issue", "3 issues". */
export const countOf = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** An agent never acts by itself, so the person it acted for is always named too. */
export const describeActor = (actor: { name: string }, actingFor: { name: string } | null) =>
  actingFor ? `${actor.name}, for ${actingFor.name}` : actor.name;
