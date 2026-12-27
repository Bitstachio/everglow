"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { chartHeight } from "@/components/charts/scale";
import { RetryButton } from "@/components/ui/retry-button";
import { Loading, Skeleton } from "@/components/ui/skeleton";

/** In the place of a chart that has no numbers yet. Say when the first ones come. */
export const ChartEmpty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-control bg-background-subtle px-6 py-6 text-center">
    <p className="font-medium">{title}</p>
    <p className="max-w-[52ch] text-pretty text-gray-900">{children}</p>
  </div>
);

/** Asks for the page's numbers again. What did load stays where it is. */
export const ReloadButton = () => {
  const router = useRouter();
  return <RetryButton retry={() => router.refresh()} />;
};

/** In the place of a chart whose numbers didn't arrive. The rest of the page stays. */
export const ChartError = () => (
  <div
    role="alert"
    className="flex flex-1 flex-col items-center justify-center gap-3 rounded-control bg-background-subtle px-6 py-4 text-center"
  >
    <div className="flex flex-col gap-1">
      <p className="font-medium">These Numbers Didn’t Load</p>
      <p className="max-w-[52ch] text-pretty text-gray-900">
        Everglow didn’t answer the way it should. Try again in a moment.
      </p>
    </div>
    <ReloadButton />
  </div>
);

type ChartSkeletonProps = {
  label: string;
  /** The same as the chart's, so nothing moves when it comes. */
  height?: number;
  hasLegend?: boolean;
};

/** The shape of a chart while its numbers are on their way. */
export const ChartSkeleton = ({ label, height = 200, hasLegend = false }: ChartSkeletonProps) => (
  <Loading label={`Loading ${label}`}>
    <div className="flex flex-col gap-4" style={{ height: chartHeight(height, hasLegend) }}>
      {hasLegend && (
        <span className="flex h-4.5 items-center">
          <Skeleton className="w-56 max-w-full" />
        </span>
      )}
      {/* The numbers of the axis on the left, and the labels underneath. */}
      <div className="flex flex-1 pb-7 pl-12.5">
        <div className="flex-1 rounded-control bg-gray-200 motion-safe:animate-pulse" />
      </div>
    </div>
  </Loading>
);

/** Any text would do. This one has words of the usual length, so its lines break as often as real ones. */
const WORDS = "The numbers of these days are on their way from Everglow and will be here in a moment. ".repeat(5);

/**
 * Text that is on its way: a gray bar for each line it will take, however wide the screen is. It has no label, because
 * the placeholder it belongs to says what is loading.
 */
export const TextSkeleton = ({ length }: { /** In letters, of the longest text that can come. */ length: number }) => (
  <span
    aria-hidden="true"
    className="bg-[linear-gradient(transparent_12%,var(--color-gray-200)_12%_88%,transparent_88%)] box-decoration-clone text-transparent select-none motion-safe:animate-pulse"
  >
    {WORDS.slice(0, length)}
  </span>
);
