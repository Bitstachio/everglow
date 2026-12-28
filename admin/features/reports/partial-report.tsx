import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyId } from "@/components/ui/copy-id";
import { DetailsList } from "@/components/ui/details-list";
import { Note } from "@/components/ui/note";
import { PageHeader } from "@/components/ui/page-header";
import { Cell, RowHeader, TableRow } from "@/components/ui/table";
import { DateTime, DeadlineTitle, TimeAgo, TimeLeft } from "@/components/ui/time";
import { describeOutcome, describeOverdue } from "@/features/reports/describe-report";
import { ReportedEvent } from "@/features/reports/reported-event";
import type { PartialReport } from "@/lib/api/reports";

const UNREADABLE = "Can’t be read";

const isClosed = ({ status, resolvedAt }: PartialReport) =>
  status === "UNKNOWN" ? Boolean(resolvedAt) : status !== "OPEN";

const eventOf = ({ eventId, eventTitle }: PartialReport) => {
  if (eventTitle === undefined) return UNREADABLE;
  // Without its ID we can't say whether the event is still there.
  return eventId === undefined ? `“${eventTitle}”` : <ReportedEvent report={{ eventId, eventTitle }} />;
};

const statusOf = ({ status }: PartialReport) => {
  if (status === "UNKNOWN") return UNREADABLE;
  return status === "OPEN" ? "Open" : describeOutcome(status);
};

/** A link to it, for a row that says no more than that. */
export const PartialReportLink = ({ report }: { report: PartialReport }) => (
  <Link href={`/reports/${report.id}`} prefetch={false} className="font-medium wrap-anywhere hover:underline">
    Report {report.id.slice(0, 8)}
  </Link>
);

/** A report that this dashboard can't read all of, in the list with the others: found in time, and not decided. */
export const PartialReportRow = ({ report, now }: { report: PartialReport; now: number }) => {
  const { createdAt, dueAt, removalDueAt, resolvedAt } = report;
  return (
    <TableRow>
      <RowHeader>
        <span className="flex flex-col items-start gap-1.5">
          <Badge tone="amber">Can’t Be Read Fully</Badge>
          <PartialReportLink report={report} />
        </span>
      </RowHeader>
      <Cell>{eventOf(report)}</Cell>
      <Cell muted>This dashboard can’t read all of it, and probably needs an update.</Cell>
      {isClosed(report) ? (
        <>
          <Cell muted>{resolvedAt ? <DateTime at={resolvedAt} style="date" /> : UNREADABLE}</Cell>
          <Cell align="right">{statusOf(report)}</Cell>
        </>
      ) : (
        <>
          <Cell muted>{createdAt ? <TimeAgo at={createdAt} now={now} /> : UNREADABLE}</Cell>
          <Cell align="right">
            {dueAt ? (
              <TimeLeft at={dueAt} now={now} overdue={describeOverdue(report)} urgent={Boolean(removalDueAt)} />
            ) : (
              dueAt === undefined && UNREADABLE
            )}
          </Cell>
        </>
      )}
    </TableRow>
  );
};

const Deadline = ({ report, now }: { report: PartialReport; now: number }) => {
  if (isClosed(report)) return null;
  const { dueAt, removalDueAt } = report;
  if (dueAt === undefined) return <Note tone="red">This report may have a deadline that can’t be read here.</Note>;
  if (dueAt === null) return null;

  return (
    <Note tone="red" title={<DeadlineTitle at={dueAt} now={now} overdue={describeOverdue(report)} />}>
      {removalDueAt ? "The law asks for a decision by " : "It is due by "}
      <DateTime at={dueAt} />.
    </Note>
  );
};

/** The page of such a report. It has no buttons: what they would do depends on what can't be read. */
export const PartialReportPage = ({ report, now }: { report: PartialReport; now: number }) => (
  <>
    <PageHeader
      back={{ href: "/reports", label: "Reports" }}
      title="Report"
      description="This dashboard can’t read all of it."
    />
    <Deadline report={report} now={now} />
    <Card title="This Report Can’t Be Decided Here Yet">
      <p className="text-pretty">
        Everglow says something about it that this dashboard doesn’t understand, such as a new reason. Ask whoever runs
        Everglow to update the dashboard, and send them the ID.
      </p>
      {!isClosed(report) && report.eventId && (
        <p className="text-pretty">
          If it can’t wait, suspend the event on its own page. That hides its photos and cover from everyone in it.
        </p>
      )}
      <DetailsList
        details={[
          { label: "Report ID", value: <CopyId id={report.id} of="Report" /> },
          { label: "Event", value: eventOf(report) },
          { label: "Status", value: statusOf(report) },
          { label: "Filed", value: report.createdAt ? <DateTime at={report.createdAt} /> : UNREADABLE },
        ]}
      />
      <div>
        <PageLink href="/reports">View Reports</PageLink>
      </div>
    </Card>
  </>
);
