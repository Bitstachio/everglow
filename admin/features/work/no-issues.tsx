import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { newIssueHref } from "@/features/work/describe-issue";
import { issuesHref, type IssueView, unfiltered } from "@/features/work/issue-view";

/** The tracker is still empty. */
export const NoIssuesYet = () => (
  <EmptyState title="No Issues Yet" description="Write down the first piece of work.">
    <PageLink href={newIssueHref()}>New Issue</PageLink>
  </EmptyState>
);

/** There are issues, but the search and the filters leave all of them out. */
export const NothingMatches = ({ view }: { view: IssueView }) => (
  <EmptyState title="No Matching Issues" description="Try fewer words, or take a filter away.">
    <PageLink href={issuesHref({ ...view, ...unfiltered })}>Clear Filters</PageLink>
  </EmptyState>
);
