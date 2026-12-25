import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { DateTime, TimeAgo, TimeLeft } from "@/components/ui/time";
import {
  describeClosing,
  describeEscalations,
  describeOutcome,
  describeOverdue,
  describeTarget,
  isModeratorsOnly,
  reasonLabels,
  reasonTone,
} from "@/features/reports/describe-report";
import { PartialReportRow } from "@/features/reports/partial-report";
import { ReportedEvent } from "@/features/reports/reported-event";
import { ReportsAboutYou } from "@/features/reports/reports-about-you";
import { columnsOf, MIN_WIDTH } from "@/features/reports/report-table-skeleton";
import { isFiltered, type ReportView, type Tab, viewHref, withoutFilters } from "@/features/reports/report-view";
import { isPartial, type ReportListItem, type ReportPage } from "@/lib/api/reports";
import { serverNow } from "@/lib/time";

const why = (report: ReportListItem, staffId: string) => {
  if (report.status !== "OPEN") return describeClosing(report, staffId);
  return report.queue === "ORGANIZERS" ? "With the event’s organizers." : describeEscalations(report)[0];
};

const ReportRow = ({ report, staffId, now }: { report: ReportListItem; staffId: string; now: number }) => (
  <TableRow>
    <RowHeader>
      <span className="flex flex-col items-start gap-1.5">
        <Badge tone={reasonTone(report)}>{reasonLabels[report.reason]}</Badge>
        {/* Never fetched ahead: opening a report is logged under the moderator's name. */}
        <Link href={`/reports/${report.id}`} prefetch={false} className="font-medium wrap-anywhere hover:underline">
          {describeTarget(report)}
        </Link>
      </span>
    </RowHeader>
    <Cell>
      <ReportedEvent report={report} />
    </Cell>
    <Cell muted>{why(report, staffId)}</Cell>
    {report.status === "OPEN" ? (
      <>
        <Cell muted>
          <TimeAgo at={report.createdAt} now={now} />
        </Cell>
        <Cell align="right">
          {report.dueAt && (
            <TimeLeft
              at={report.dueAt}
              now={now}
              overdue={describeOverdue(report)}
              urgent={isModeratorsOnly(report.reason)}
            />
          )}
        </Cell>
      </>
    ) : (
      <>
        <Cell muted>{report.resolvedAt && <DateTime at={report.resolvedAt} style="date" />}</Cell>
        <Cell align="right">
          <span className="font-medium">{describeOutcome(report.status)}</span>
        </Cell>
      </>
    )}
  </TableRow>
);

const nothingYet: Record<Tab, { title: string; description: string }> = {
  platform: { title: "Nothing to Decide", description: "No open report is waiting for a moderator." },
  organizers: { title: "Nothing With Organizers", description: "No event’s organizers have an open report." },
  closed: { title: "No Closed Reports", description: "Nobody has closed a report yet, or none is left." },
};

const Empty = ({ view }: { view: ReportView }) => {
  // Reports leave the queue when they are closed, so a page that had some can be empty later.
  if (view.page.number > 1) {
    return <EmptyState title="Nothing Left on This Page" description="The pages before it may still have reports." />;
  }
  if (!isFiltered(view)) return <EmptyState {...nothingYet[view.tab]} />;
  return (
    <EmptyState
      title="No Matching Reports"
      description={
        view.search
          ? "Search for a part of the event’s title, or a whole report ID. Look in the other tabs too."
          : "No report in this tab matches. Look in the other tabs too."
      }
    >
      <PageLink href={viewHref(withoutFilters(view))}>Clear Filters</PageLink>
    </EmptyState>
  );
};

type ReportTableProps = { reports: Promise<ReportPage>; view: ReportView; staffId: string };

export const ReportTable = async ({ reports, view, staffId }: ReportTableProps) => {
  const { items, aboutCaller, nextCursor } = await reports;
  const now = serverNow();

  return (
    <div className="flex flex-col gap-4">
      <ReportsAboutYou reports={aboutCaller} now={now} />
      {items.length > 0 ? (
        <Table label="Reports" columns={columnsOf[view.tab]} minWidth={MIN_WIDTH}>
          {items.map((report) =>
            isPartial(report) ? (
              <PartialReportRow key={report.id} report={report} now={now} />
            ) : (
              <ReportRow key={report.id} report={report} staffId={staffId} now={now} />
            ),
          )}
        </Table>
      ) : (
        aboutCaller.length === 0 && <Empty view={view} />
      )}
      <Pagination
        label="Report Pages"
        page={view.page}
        nextCursor={nextCursor}
        count={items.length}
        nouns={["report", "reports"]}
        hrefOf={(page) => viewHref({ ...view, page })}
      />
    </div>
  );
};
