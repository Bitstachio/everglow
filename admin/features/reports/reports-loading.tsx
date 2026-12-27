"use client";

import { useSearchParams } from "next/navigation";
import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { ReportTableSkeleton } from "@/features/reports/report-table-skeleton";
import { readView } from "@/features/reports/report-view";
import { ReportsFrame } from "@/features/reports/reports-frame";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const ReportsLoading = () => {
  const params = useSearchParams();
  const view = readView({ ...Object.fromEntries(params), after: params.getAll("after") });

  return (
    <ReportsFrame view={view} loadedAt={<LoadedAtSkeleton />}>
      <ReportTableSkeleton tab={view.tab} />
    </ReportsFrame>
  );
};
