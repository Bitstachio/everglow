import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { Skeleton } from "@/components/ui/skeleton";
import { IssueTableSkeleton } from "@/features/work/issue-table";

/** Two groups, because most views have at least that many. */
export const IssueListSkeleton = () => (
  <div className="flex flex-col gap-6">
    <div className="-mb-3 flex justify-end">
      <LoadedAtSkeleton />
    </div>
    {[1, 2].map((group) => (
      <div key={group} className="flex flex-col gap-3">
        <span aria-hidden="true" className="flex h-6 items-center">
          <Skeleton className="w-36" />
        </span>
        <IssueTableSkeleton />
      </div>
    ))}
  </div>
);
