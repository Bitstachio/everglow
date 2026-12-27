import { type ReactNode, Suspense } from "react";
import { TextSkeleton } from "@/components/charts/chart-states";
import { Steady } from "@/components/charts/steady";
import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { PageHeader } from "@/components/ui/page-header";
import { PeriodSelect } from "@/features/measure/components/period-select";
import type { Period } from "@/features/measure/period";

type ScreenHeaderProps = {
  title: string;
  description: string;
  /** Null while the page itself is loading. */
  period: Period | null;
  /** How new the numbers are. */
  freshness: (period: Period) => ReactNode;
  /** More buttons, after the period. */
  children?: ReactNode;
};

/** The top of a page with numbers. It is there at once, and the numbers follow. */
export const ScreenHeader = ({ title, description, period, freshness, children }: ScreenHeaderProps) => (
  <>
    <PageHeader
      title={title}
      description={description}
      actions={
        <>
          <PeriodSelect />
          {children}
        </>
      }
    />
    {/* In a row of its own: how long it is depends on the numbers, and it must not push the page around. */}
    <Steady placeholder={<FreshnessRoom />}>
      {period ? (
        <Suspense key={period.days} fallback={<LoadedAtSkeleton />}>
          {freshness(period)}
        </Suspense>
      ) : (
        <LoadedAtSkeleton />
      )}
    </Steady>
  </>
);

/** The longest LoadedAt: "Not enough data yet: 3 of 30 days counted · Loaded just now", with its button. */
const FreshnessRoom = () => (
  <div className="flex min-h-8 flex-wrap items-center gap-3 pointer-coarse:min-h-11">
    <p className="text-[13px]">
      <TextSkeleton length={62} />
    </p>
    <span className="h-8 w-28 pointer-coarse:h-11" />
  </div>
);
