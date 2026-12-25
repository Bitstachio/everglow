"use client";

import { PickMenu } from "@/components/ui/pick-menu";
import { Cell, type Column, RowHeader, Table, TableSkeleton } from "@/components/ui/table";
import { Icon } from "@/components/ui/icon";
import { TimeAgo } from "@/components/ui/time";
import { useIssueEditor } from "@/features/work/issue-editor";
import { PriorityIcon } from "@/features/work/issue-marks";
import { IssueName, IssueRow } from "@/features/work/issue-row";
import type { IssueSummary } from "@/features/work/list-issues";
import { RowValue } from "@/features/work/row-value";
import { useIssueValues } from "@/features/work/use-issue-values";

const MIN_WIDTH = "min-w-235";

const columns: Column[] = [
  { label: "Issue", width: "w-[41%]" },
  { label: "Status", width: "w-[12%]" },
  { label: "Labels", width: "w-[20%]" },
  { label: "Assignee", width: "w-[16%]" },
  { label: "Updated", width: "w-[11%]" },
];

const RowPriority = () => {
  const { issue, form } = useIssueEditor();
  const { values } = useIssueValues();

  return (
    <PickMenu
      {...values.priority}
      label={`${issue.key} Priority`}
      className="-mx-2.5 -my-2 flex size-9 flex-none cursor-pointer items-center justify-center rounded-control -outline-offset-2 hover:bg-gray-100 pointer-coarse:-mx-3.5 pointer-coarse:-my-3 pointer-coarse:size-11 [&:has(+:popover-open)]:bg-gray-100"
    >
      <PriorityIcon priority={form.priority} isNamed />
    </PickMenu>
  );
};

const tag =
  "group/tag flex min-h-8 cursor-pointer items-center rounded-control px-0.5 text-left -outline-offset-2 hover:bg-gray-100 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center [&:has(+:popover-open)]:bg-gray-100";

/** The type, the area and the labels. */
const RowTags = () => {
  const { issue } = useIssueEditor();
  const { values, hasLabels } = useIssueValues();
  const { type, area, labels } = values;

  return (
    <div className="-mx-0.5 -my-1 flex flex-wrap items-center pointer-coarse:-my-2.5">
      <PickMenu {...type} label={`${issue.key} Type`} className={tag} />
      <PickMenu {...area} label={`${issue.key} Area`} className={tag} />
      <PickMenu {...labels} label={`${issue.key} Labels`} className={tag}>
        {/* With a mouse only on the row it is over, or every row would ask for a label. */}
        {hasLabels ? (
          labels.children
        ) : (
          <span className="flex size-5.5 items-center justify-center rounded-control border border-dashed border-gray-500 text-gray-900 opacity-0 group-hover/row:opacity-100 group-focus-visible/tag:opacity-100 group-[&:has(+:popover-open)]/tag:opacity-100 pointer-coarse:opacity-100">
            <Icon name="add" />
          </span>
        )}
      </PickMenu>
    </div>
  );
};

const RowUpdated = ({ issue, now }: { issue: IssueSummary; now: number }) => {
  const current = useIssueEditor();
  // The list isn't loaded again after a change, so it can't say when that was. It was a moment ago.
  return current.issue.version > issue.version ? "Just now" : <TimeAgo at={issue.updatedAt.toISOString()} now={now} />;
};

const SummaryRow = ({ issue, now }: { issue: IssueSummary; now: number }) => (
  <IssueRow issue={issue}>
    <RowHeader>
      <span className="flex items-start gap-3">
        <span className="flex pt-0.5">
          <RowPriority />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>
            <IssueName issue={issue} />
          </span>
          {issue.subIssueProgress.total > 0 && (
            <span className="text-[13px] leading-4.5 text-gray-900">
              {issue.subIssueProgress.done} of {issue.subIssueProgress.total} sub-issues done
            </span>
          )}
        </span>
      </span>
    </RowHeader>
    <Cell>
      <RowValue name="status" />
    </Cell>
    <Cell>
      <RowTags />
    </Cell>
    <Cell>
      <RowValue name="assignee" />
    </Cell>
    <Cell>
      <RowUpdated issue={issue} now={now} />
    </Cell>
  </IssueRow>
);

type IssueTableProps = {
  /** Names the table for a screen reader. */
  label: string;
  issues: IssueSummary[];
  now: number;
};

export const IssueTable = ({ label, issues, now }: IssueTableProps) => (
  <Table label={label} columns={columns} minWidth={MIN_WIDTH}>
    {issues.map((issue) => (
      <SummaryRow key={issue.key} issue={issue} now={now} />
    ))}
  </Table>
);

export const IssueTableSkeleton = () => (
  <TableSkeleton label="Issues" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-6" />
);
