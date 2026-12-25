import { PageHeader } from "@/components/ui/page-header";
import { Loading, Skeleton } from "@/components/ui/skeleton";

/** As high as the real card most often is, so that little moves when the report arrives. */
const CardSkeleton = ({ height }: { height: string }) => (
  <div className={`flex flex-col gap-5 rounded-card p-6 shadow-card ${height}`}>
    <Skeleton className="h-5 w-32" />
    <Skeleton />
    <Skeleton className="w-2/3" />
  </div>
);

const ReportLoading = () => (
  <>
    <PageHeader
      back={{ href: "/reports", label: "Reports" }}
      title="Report"
      description={<Skeleton className="my-0.5 w-80 max-w-full" />}
    />
    <Loading label="Loading Report">
      <div className="flex flex-col gap-6">
        <Skeleton className="h-20.5 sm:h-10.5" />
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
            <CardSkeleton height="h-88" />
            <CardSkeleton height="h-143 sm:h-81" />
            <CardSkeleton height="h-45 sm:h-34" />
            <CardSkeleton height="h-62 sm:h-47" />
          </div>
          <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-6">
            <CardSkeleton height="h-115" />
            <CardSkeleton height="h-71" />
            <CardSkeleton height="h-61" />
          </div>
        </div>
      </div>
    </Loading>
  </>
);

export default ReportLoading;
