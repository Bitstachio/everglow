import type { ActivityEntry, FieldChange } from "@/features/work/activity";
import { priorityLabels, statusLabels } from "@/features/work/describe-issue";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";

const listOf = (names: string[]) => (names.length ? names.join(", ") : "none");
const labelOf = (labels: Record<string, string>, value: string) => labels[value] ?? value;

const describeChange = (change: FieldChange): string => {
  switch (change.field) {
    case "title":
      return `Renamed, it was “${change.from}”`;
    case "description":
      return "Description edited";
    case "status":
      return `Moved to ${labelOf(statusLabels satisfies Record<IssueStatus, string>, change.to)}`;
    case "priority":
      return `Priority: ${labelOf(priorityLabels satisfies Record<IssuePriority, string>, change.to)}`;
    case "type":
      return `Type: ${change.to.name}`;
    case "area":
      return `Area: ${change.to.name}`;
    case "project":
      return change.to ? `Added to ${change.to.name}` : `Taken out of ${change.from?.name}`;
    case "assignee":
      return change.to ? `Assigned to ${change.to.name}` : "Unassigned";
    case "labels":
      return `Labels: ${listOf(change.to.map(({ name }) => name))}`;
    case "parent":
      return change.to ? `Made a sub-issue of ${change.to.key}` : `No longer part of ${change.from?.key}`;
    case "blockedBy":
      return change.to.length ? `Blocked by ${listOf(change.to.map(({ key }) => key))}` : "Not blocked any more";
  }
};

/** What happened, in a few words. Who did it stands under it. */
export const describeEntry = (entry: ActivityEntry): string => {
  switch (entry.kind) {
    case "CREATED":
      return "Created";
    case "CHANGED":
      return describeChange(entry.data);
    case "COMMENTED":
      return "Commented";
    case "COMMENT_EDITED":
      return "Comment edited";
    case "COMMENT_DELETED":
      return "Comment deleted";
    case "SUB_ISSUE_ADDED":
      return `Sub-issue ${entry.data.key} added`;
    case "SUB_ISSUE_REMOVED":
      return `Sub-issue ${entry.data.key} taken out`;
    case "SUB_ISSUE_CLOSED":
      return `${entry.data.key} closed`;
    case "SUB_ISSUE_REOPENED":
      return `${entry.data.key} opened again`;
  }
};
