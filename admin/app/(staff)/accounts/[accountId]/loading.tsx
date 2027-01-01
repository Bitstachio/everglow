import { StatRow } from "@/components/charts/stat-tile";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { AccountEventTableSkeleton } from "@/features/accounts/account-event-table-skeleton";

const TileSkeleton = () => (
  <div className="flex h-33.5 flex-col justify-between rounded-card bg-background p-5 shadow-card">
    <Skeleton className="w-24" />
    <Skeleton className="h-8 w-16" />
    <Skeleton className="w-3/4" />
  </div>
);

const AccountLoading = () => (
  <>
    <PageHeader
      back={{ href: "/accounts", label: "Accounts" }}
      title="Account"
      description={<Skeleton className="my-0.5 w-64 max-w-full" />}
      actions={<Skeleton className="h-6 w-14" />}
    />
    <Loading label="Loading Account">
      <div className="flex flex-col gap-6">
        <StatRow>
          <TileSkeleton />
          <TileSkeleton />
          <TileSkeleton />
        </StatRow>
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
            <Card title="Events" description="The last joined first. Photos are never shown here.">
              <AccountEventTableSkeleton />
            </Card>
          </div>
          <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
            <Card title="Account">
              <Skeleton className="h-66" />
            </Card>
            <Card title="Profile Picture">
              <Skeleton className="h-65" />
            </Card>
          </div>
        </div>
      </div>
    </Loading>
  </>
);

export default AccountLoading;
