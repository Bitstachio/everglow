import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

const ReportNotFound = () => (
  <EmptyState
    heading="h1"
    title="Report Not Found"
    description="No report has this ID. Closed reports are deleted after a year, unless a hold keeps them."
  >
    <PageLink href="/reports">View Reports</PageLink>
  </EmptyState>
);

export default ReportNotFound;
