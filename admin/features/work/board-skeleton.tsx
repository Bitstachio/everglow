import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { BOARD_STATUSES, BoardColumn, BoardColumns } from "@/features/work/board-columns";

export const BoardSkeleton = () => (
  <div className="flex flex-col gap-3">
    <div className="flex justify-end">
      <LoadedAtSkeleton />
    </div>
    <Loading label="Loading Issues">
      <BoardColumns>
        {BOARD_STATUSES.map((status) => (
          <BoardColumn key={status} status={status} count={<Skeleton className="w-6" />}>
            {[1, 2].map((card) => (
              <div key={card} className="flex flex-col gap-3 rounded-table bg-background p-3 shadow-card">
                <Skeleton className="w-20" />
                <Skeleton />
                <Skeleton className="w-2/3" />
                <Skeleton className="w-24" />
              </div>
            ))}
          </BoardColumn>
        ))}
      </BoardColumns>
    </Loading>
  </div>
);
