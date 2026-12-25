import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAtWhenReady } from "@/components/ui/loaded-at-when-ready";
import { ReportTable } from "@/features/reports/report-table";
import { ReportTableSkeleton } from "@/features/reports/report-table-skeleton";
import { readView, viewFilters, viewHref } from "@/features/reports/report-view";
import { ReportsFrame } from "@/features/reports/reports-frame";
import { listReports, type ReportPage } from "@/lib/api/reports";
import { requireStaff } from "@/lib/auth/staff";
import { readId } from "@/lib/read-id";

export const metadata: Metadata = { title: "Reports" };

const nothing: ReportPage = { items: [], aboutCaller: [], nextCursor: null };

const ReportsPage = async ({ searchParams }: PageProps<"/reports">) => {
  const { id: staffId } = await requireStaff();
  const view = readView(await searchParams);
  // It opens from any tab, and the address of a report says more than a list with one row.
  const reportId = view.search && readId(view.search);
  if (reportId) redirect(`/reports/${reportId}`);

  // A new key for each view, so the old rows never stand under the new tab while it loads.
  const key = viewHref(view);
  const filters = viewFilters(view);
  const reports = filters ? listReports(filters) : Promise.resolve(nothing);

  return (
    <ReportsFrame view={view} loadedAt={<LoadedAtWhenReady key={key} data={reports} />}>
      <LoadBoundary key={key} what="The reports">
        <Suspense fallback={<ReportTableSkeleton tab={view.tab} />}>
          <ReportTable reports={reports} view={view} staffId={staffId} />
        </Suspense>
      </LoadBoundary>
    </ReportsFrame>
  );
};

export default ReportsPage;
