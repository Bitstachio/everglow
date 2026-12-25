import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

const IssueNotFound = () => (
  <EmptyState
    heading="h1"
    title="Issue Not Found"
    description="Check the key. An issue’s key looks like EV-412, and issues are never deleted."
  >
    <PageLink href="/issues">View Issues</PageLink>
  </EmptyState>
);

export default IssueNotFound;
