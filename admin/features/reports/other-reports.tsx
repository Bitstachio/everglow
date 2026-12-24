import Link from "next/link";
import { Suspense } from "react";
import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { Cell, type Column, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time";
import { describeTarget, reasonLabels } from "@/features/reports/describe-report";
import { PartialReportLink } from "@/features/reports/partial-report";
import { ReportedAccount } from "@/features/reports/reported-account";
import { isPartial, listReports, type PartialReport, type Report, type ReportListItem } from "@/lib/api/reports";
import { serverNow } from "@/lib/time";

const TITLE = "Other Open Reports in This Event";
const MIN_WIDTH = "min-w-130";

const columns: Column[] = [
  { label: "Reason", width: "w-[26%]" },
  { label: "About", width: "w-[36%]" },
  { label: "Queue", width: "w-[20%]" },
  { label: "Filed", width: "w-[18%]" },
];

const About = ({ other, report }: { other: ReportListItem; report: Report }) => {
  if (other.photoId && other.photoId === report.photoId) return "This photo";
  if (other.targetType === "EVENT") return describeTarget(other);
  return (
    <>
      {other.targetType === "PHOTO" ? "Another photo by " : "Member "}
      <ReportedAccount report={other} />
    </>
  );
};

const queues = { PLATFORM: "Platform", ORGANIZERS: "Organizers", UNKNOWN: "—" };

const OtherRow = ({ other, report, now }: { other: ReportListItem; report: Report; now: number }) => (
  <TableRow>
    <RowHeader>
      <Link href={`/reports/${other.id}`} prefetch={false} className="font-medium hover:underline">
        {reasonLabels[other.reason]}
      </Link>
    </RowHeader>
    <Cell>
      <span className="wrap-anywhere">
        <About other={other} report={report} />
      </span>
    </Cell>
    <Cell muted>{queues[other.queue]}</Cell>
    <Cell muted>
      <TimeAgo at={other.createdAt} now={now} />
    </Cell>
  </TableRow>
);

const PartialRow = ({ other, now }: { other: PartialReport; now: number }) => (
  <TableRow>
    <RowHeader>
      <PartialReportLink report={other} />
    </RowHeader>
    <Cell muted>This dashboard can’t read all of it.</Cell>
    <Cell muted>{queues[other.queue]}</Cell>
    <Cell muted>{other.createdAt ? <TimeAgo at={other.createdAt} now={now} /> : "—"}</Cell>
  </TableRow>
);

/** What else is open in the event, in both queues: a pattern can show here. */
const findOthers = async (report: Report, eventId: string) => {
  const page = await listReports({
    queue: ["PLATFORM", "ORGANIZERS"],
    status: ["OPEN"],
    sort: "TIME_LEFT",
    eventId,
  });
  return { reports: page.items.filter(({ id }) => id !== report.id), isMore: page.nextCursor !== null };
};

const OthersTable = async ({ report, eventId }: { report: Report; eventId: string }) => {
  const others = await findOthers(report, eventId);
  if (others.reports.length === 0) return <p className="text-gray-900">There are none.</p>;

  const now = serverNow();
  return (
    <>
      <Table label={TITLE} columns={columns} minWidth={MIN_WIDTH}>
        {others.reports.map((other) =>
          isPartial(other) ? (
            <PartialRow key={other.id} other={other} now={now} />
          ) : (
            <OtherRow key={other.id} other={other} report={report} now={now} />
          ),
        )}
      </Table>
      {others.isMore && <p className="text-[13px] text-gray-900">There are more: see all of this event’s reports.</p>}
    </>
  );
};

export const OtherReports = ({ report, eventId }: { report: Report; eventId: string }) => (
  <Card
    title={TITLE}
    description={report.status === "OPEN" ? "Look for a pattern before you decide." : undefined}
    action={<PageLink href={`/reports?event=${eventId}`}>View Event’s Reports</PageLink>}
  >
    {/* The report itself is on the page and can be decided without these. */}
    <LoadBoundary what="The other reports">
      <Suspense
        fallback={
          <TableSkeleton label="Other Reports" columns={columns} minWidth={MIN_WIDTH} rows={2} rowHeight="h-5" />
        }
      >
        <OthersTable report={report} eventId={eventId} />
      </Suspense>
    </LoadBoundary>
  </Card>
);
