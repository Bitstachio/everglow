"use client";

import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import { TableRow } from "@/components/ui/table";
import { issueHref } from "@/features/work/describe-issue";
import { type RowIssue, toEditableRow } from "@/features/work/editable-issue";
import { IssueEditor } from "@/features/work/issue-editor";
import { IssueKey } from "@/features/work/issue-marks";

/** A press anywhere that isn't for something else opens the issue, in a new tab with the usual key. */
const openIssue = ({ target, currentTarget, metaKey, ctrlKey, shiftKey }: MouseEvent) => {
  if (!(target instanceof Element) || target.closest("a, button, [popover]")) return;
  // Someone is selecting text, for example to copy the key.
  if (getSelection()?.isCollapsed === false) return;
  const keys = { metaKey, ctrlKey, shiftKey };
  currentTarget
    .querySelector("[data-opens]")
    ?.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true, cancelable: true, ...keys }));
};

/** An issue in a table. What it holds can be changed right there; the rest of the row opens it. */
export const IssueRow = ({ issue, children }: { issue: RowIssue; children: ReactNode }) => (
  <IssueEditor issue={toEditableRow(issue)}>
    <TableRow onClick={openIssue}>{children}</TableRow>
  </IssueEditor>
);

export const IssueName = ({ issue: { key, title } }: { issue: Pick<RowIssue, "key" | "title"> }) => (
  <>
    <IssueKey>{key}</IssueKey>{" "}
    <Link data-opens href={issueHref(key)} prefetch={false} className="ml-1 font-medium wrap-anywhere hover:underline">
      {title}
    </Link>
  </>
);
