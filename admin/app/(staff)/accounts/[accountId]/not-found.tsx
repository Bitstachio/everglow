import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

const AccountNotFound = () => (
  <EmptyState
    heading="h1"
    title="Account Not Found"
    description="No account has this ID. It may have been deleted since."
  >
    <PageLink href="/accounts">View Accounts</PageLink>
  </EmptyState>
);

export default AccountNotFound;
