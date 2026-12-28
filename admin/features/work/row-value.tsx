"use client";

import { PickMenu } from "@/components/ui/pick-menu";
import { useIssueEditor } from "@/features/work/issue-editor";
import { type SimpleValue, useIssueValues } from "@/features/work/use-issue-values";

/** Larger than what it shows, without making the row any higher. */
const look =
  "-mx-2 -my-1.5 inline-flex min-h-9 max-w-[calc(100%+1rem)] cursor-pointer items-center rounded-control px-2 text-left -outline-offset-2 hover:bg-gray-100 pointer-coarse:-my-2.5 pointer-coarse:min-h-11 [&:has(+:popover-open)]:bg-gray-100";

/** One value of the issue in this row, as a button that changes it. */
export const RowValue = ({ name }: { name: Extract<SimpleValue, "status" | "assignee"> }) => {
  const { values } = useIssueValues();
  const { issue } = useIssueEditor();
  const value = values[name];
  // There can be a hundred of them on a page, so each one says whose it is.
  return <PickMenu {...value} label={`${issue.key} ${value.label}`} className={look} />;
};
