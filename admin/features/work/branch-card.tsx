import { Card } from "@/components/ui/card";
import { CopyText } from "@/components/ui/copy-text";
import { branchNameOf } from "@/features/work/branch-name";
import type { IssueDetails } from "@/features/work/issue-shape";

export const BranchCard = ({ issue }: { issue: IssueDetails }) => {
  const name = branchNameOf(issue);
  if (!name) return null;
  return (
    <Card title="Branch" description="Named the way the team names branches.">
      <CopyText label="Copy Branch Name" text={name} />
    </Card>
  );
};
