import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

const PageNotFound = () => (
  <EmptyState heading="h1" title="Page Not Found" description="Nothing lives at this address. It may have moved.">
    <PageLink href="/">Open Dashboard</PageLink>
  </EmptyState>
);

export default PageNotFound;
