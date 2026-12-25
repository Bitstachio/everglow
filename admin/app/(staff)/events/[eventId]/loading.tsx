import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { MemberTableSkeleton } from "@/features/events/member-table-skeleton";

const EventLoading = () => (
  <>
    <PageHeader
      back={{ href: "/events", label: "Events" }}
      title="Event"
      description={<Skeleton className="my-0.5 h-9 w-64 max-w-full sm:h-4" />}
      actions={<Skeleton className="h-6 w-14" />}
    />
    <Loading label="Loading Event">
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
          <Card title="Capacity" description="Its plan’s limits, with anything extra it was given.">
            <Skeleton className="h-23" />
          </Card>
          <Card title="Members" description="The first to join comes first.">
            <MemberTableSkeleton />
          </Card>
        </div>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
          <Card title="Event">
            <Skeleton className="h-27" />
          </Card>
          <Card title="Schedule">
            <Skeleton className="h-40" />
          </Card>
        </div>
      </div>
    </Loading>
  </>
);

export default EventLoading;
