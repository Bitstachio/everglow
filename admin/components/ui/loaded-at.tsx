import { RefreshButton } from "@/components/ui/refresh-button";
import { Skeleton } from "@/components/ui/skeleton";
import { TimeAgo } from "@/components/ui/time";

type LoadedAtProps = {
  /** The server's clock when it loaded. */
  now: number;
  /** What the data covers, when that ends before now: "Counted up to Dec 20". */
  covers?: string;
};

/**
 * How old the data on a page is, with a button to load it again. Only on a click: the API logs who was shown what, so a
 * page that refreshed itself would write down that someone looked when nobody did.
 */
export const LoadedAt = ({ now, covers }: LoadedAtProps) => (
  <div className="flex min-h-8 flex-wrap items-center gap-3 pointer-coarse:min-h-11">
    <p className="text-[13px] text-gray-900 tabular-nums">
      {covers && `${covers} · `}Loaded{" "}
      <span className="lowercase">
        <TimeAgo at={new Date(now).toISOString()} now={now} />
      </span>
    </p>
    <RefreshButton />
  </div>
);

/** Keeps its place while the data is on its way. */
export const LoadedAtSkeleton = () => (
  <div aria-hidden="true" className="flex h-8 items-center pointer-coarse:h-11">
    <Skeleton className="w-52" />
  </div>
);
