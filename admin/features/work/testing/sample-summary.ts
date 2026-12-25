import type { IssueSummary } from "@/features/work/list-issues";

/** An issue as a list or the board loads it. */
export const summaryOf = (key: string, changes: Partial<IssueSummary> = {}): IssueSummary => ({
  key,
  version: 3,
  title: "Save photos",
  status: "TODO",
  priority: "HIGH",
  updatedAt: new Date("2026-12-20T12:00:00Z"),
  type: { id: "bug", name: "Bug" },
  area: { id: "api", name: "API" },
  project: null,
  labels: [],
  assignee: null,
  subIssueProgress: { done: 1, total: 3 },
  ...changes,
});
