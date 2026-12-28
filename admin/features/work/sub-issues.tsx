import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Cell, type Column, RowHeader, Table } from "@/components/ui/table";
import { isClosed, newIssueHref } from "@/features/work/describe-issue";
import { IssueName, IssueRow } from "@/features/work/issue-row";
import type { IssueDetails } from "@/features/work/issue-shape";
import { RowValue } from "@/features/work/row-value";

const columns: Column[] = [
  { label: "Issue", width: "w-[56%]" },
  { label: "Status", width: "w-[20%]" },
  { label: "Assignee", width: "w-[24%]" },
];

/** A canceled or duplicate sub-issue is closed too, but nobody will ever do it, so it isn't counted. */
const describeProgress = ({ subIssues, subIssueProgress: { done, total } }: IssueDetails) => {
  if (!subIssues.length) return "None yet. Add some when this is more than one piece of work.";
  if (!total) return "None of them will be done.";
  return done === total
    ? `All ${total} done.`
    : `${done} of ${total} done. This issue can’t close until all of them are.`;
};

const Progress = ({ done, total }: IssueDetails["subIssueProgress"]) => (
  <div
    role="progressbar"
    aria-label="Sub-Issues Done"
    aria-valuemin={0}
    aria-valuemax={total}
    aria-valuenow={done}
    aria-valuetext={`${done} of ${total}`}
    className="h-2 overflow-hidden rounded-full bg-green-400 keeps-color"
  >
    <div className="h-full rounded-full bg-green-900 keeps-color" style={{ width: `${(100 * done) / total}%` }} />
  </div>
);

export const SubIssues = ({ issue }: { issue: IssueDetails }) => (
  <Card
    title="Sub-Issues"
    description={describeProgress(issue)}
    // A closed issue can't have an open part.
    action={!isClosed(issue.status) && <PageLink href={newIssueHref(issue.key)}>Add Sub-Issue</PageLink>}
  >
    {issue.subIssueProgress.total > 0 && <Progress {...issue.subIssueProgress} />}
    {issue.subIssues.length > 0 && (
      <Table label="Sub-Issues" columns={columns} minWidth="min-w-140">
        {issue.subIssues.map((subIssue) => (
          <IssueRow key={subIssue.key} issue={subIssue}>
            <RowHeader>
              <IssueName issue={subIssue} />
            </RowHeader>
            <Cell>
              <RowValue name="status" />
            </Cell>
            <Cell>
              <RowValue name="assignee" />
            </Cell>
          </IssueRow>
        ))}
      </Table>
    )}
  </Card>
);
