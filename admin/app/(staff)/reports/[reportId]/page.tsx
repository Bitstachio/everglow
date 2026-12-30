import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyId } from "@/components/ui/copy-id";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { TimeAgo } from "@/components/ui/time";
import { Timeline } from "@/components/ui/timeline";
import { IF_NONE_CAN } from "@/features/changes/refusals";
import { describeOutcome, reasonLabels } from "@/features/reports/describe-report";
import { GoFurther } from "@/features/reports/go-further";
import { KeepAsEvidence } from "@/features/reports/keep-as-evidence";
import { PartialReportPage } from "@/features/reports/partial-report";
import { openReport } from "@/features/reports/open-report";
import { OtherReports } from "@/features/reports/other-reports";
import { ReportDecision } from "@/features/reports/report-decision";
import { ReportDetails } from "@/features/reports/report-details";
import { ReportEvidence } from "@/features/reports/report-evidence";
import { ChildSafetySteps, DeadlineNote } from "@/features/reports/report-guidance";
import { historyOf } from "@/features/reports/report-history";
import { ReportedEvent } from "@/features/reports/reported-event";
import { keepsPicture } from "@/features/reports/reported-picture";
import type { Report } from "@/lib/api/reports";
import { requireStaff } from "@/lib/auth/staff";
import { readId } from "@/lib/read-id";
import { serverNow } from "@/lib/time";

/** For the decisions, which run as this page's own actions: the API gets 30 seconds to make a change. */
export const maxDuration = 60;

// Not the report's reason: a title stays in the browser's history.
export const metadata: Metadata = { title: "Report" };

const reported = { PHOTO: "A photo in", MEMBER: "A member of", EVENT: "The event" };

const StatusBadge = ({ status }: Pick<Report, "status">) =>
  status === "OPEN" ? (
    <Badge tone="amber">Open</Badge>
  ) : (
    <Badge tone={status === "ACTIONED" ? "green" : "gray"}>{describeOutcome(status)}</Badge>
  );

const ReportPage = async ({ params }: PageProps<"/reports/[reportId]">) => {
  const { id: staffId } = await requireStaff();
  const reportId = readId((await params).reportId);
  if (!reportId) notFound();

  const opened = await openReport(reportId);
  if (opened.status === "not-found") notFound();
  if (opened.status === "about-you") {
    return (
      <EmptyState
        heading="h1"
        title="This Report Is About You"
        description={
          <>
            Another moderator has to handle it. Send them its ID today: <CopyId id={reportId} of="Report" />{" "}
            {IF_NONE_CAN}
          </>
        }
      >
        <PageLink href="/reports">View Reports</PageLink>
      </EmptyState>
    );
  }

  const now = serverNow();
  if (opened.status === "partial") return <PartialReportPage report={opened.report} now={now} />;

  const { report } = opened;

  return (
    <>
      <PageHeader
        back={{ href: "/reports", label: "Reports" }}
        title={`${reasonLabels[report.reason]} Report`}
        description={
          <>
            {reported[report.targetType]} “<ReportedEvent report={report} />
            ”, filed{" "}
            <span className="lowercase">
              <TimeAgo at={report.createdAt} now={now} />
            </span>
            .
          </>
        }
        actions={<StatusBadge status={report.status} />}
      />
      <DeadlineNote report={report} now={now} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
          {report.reason === "CHILD_SAFETY" && report.status === "OPEN" && (
            <ChildSafetySteps hasPicture={keepsPicture(report)} />
          )}
          <ReportEvidence key={report.id} report={report} now={now} />
          <ReportDetails report={report} staffId={staffId} />
          {report.eventId && <OtherReports report={report} eventId={report.eventId} />}
          <Card title="History">
            <Timeline entries={historyOf(report, staffId)} />
          </Card>
        </div>
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-6">
          <ReportDecision key={report.id} report={report} staffId={staffId} now={now} />
          <KeepAsEvidence key={`${report.id}-kept`} report={report} now={now} />
          <GoFurther key={`${report.id}-further`} report={report} now={now} />
        </div>
      </div>
    </>
  );
};

export default ReportPage;
