import { Card } from "@/components/ui/card";
import { CardSkeleton, LinesSkeleton } from "@/features/work/card-skeleton";
import { IssueColumns } from "@/features/work/issue-columns";
import { Skeleton } from "@/components/ui/skeleton";

export const CommentsSkeleton = () => <LinesSkeleton of="Comments" lines={["w-48", "w-full", "w-2/3"]} />;

export const ActivitySkeleton = () => <LinesSkeleton of="Activity" lines={["w-full", "w-3/4", "w-full", "w-3/4"]} />;

export const AllActivitySkeleton = () => (
  <CardSkeleton title="Newest First" lines={["w-2/3", "w-1/2", "w-2/3", "w-1/2", "w-2/3", "w-1/2"]} />
);

/** The title and the line under it, before it is known which issue this is. */
export const HeaderSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-3">
    <Skeleton className="w-16" />
    <Skeleton className="h-7! w-96 max-w-full" />
    <Skeleton className="w-52" />
  </div>
);

export const IssueSkeleton = () => (
  <>
    <HeaderSkeleton />
    <IssueColumns
      main={
        <>
          <CardSkeleton title="Description" lines={["w-24", "w-full", "w-5/6", "w-20", "w-full", "w-2/3"]} />
          <Card title="Comments">
            <CommentsSkeleton />
          </Card>
        </>
      }
      side={
        <>
          <CardSkeleton
            title="Details"
            lines={["w-3/4", "w-2/3", "w-5/6", "w-3/4", "w-1/2", "w-1/2", "w-2/3", "w-5/6"]}
          />
          <Card title="Activity">
            <ActivitySkeleton />
          </Card>
        </>
      }
    />
  </>
);
