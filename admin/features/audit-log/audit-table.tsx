import Link from "next/link";
import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { CopyId } from "@/components/ui/copy-id";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { DateTime } from "@/components/ui/time";
import { actionLabels } from "@/features/audit-log/action-labels";
import { AccountName, PersonLine, staffNameOf } from "@/features/audit-log/audit-person";
import { columns, MIN_WIDTH } from "@/features/audit-log/audit-table-skeleton";
import { type AuditView, isFiltered, viewHref } from "@/features/audit-log/audit-view";
import { EntryDetails } from "@/features/audit-log/entry-details";
import { EventLink } from "@/features/events/event-link";
import { reasonLabels } from "@/features/reports/describe-report";
import type { AuditEntry, AuditPage } from "@/lib/api/audit-log";
import { firstPage } from "@/lib/list-page";

const actionOf = ({ action }: AuditEntry) =>
  action === "UNKNOWN" ? "Something this dashboard doesn’t know yet" : actionLabels[action];

type TwoLinesProps = { first: ReactNode; second?: ReactNode; /** Room to hit the right one. */ areLinks?: boolean };

const TwoLines = ({ first, second, areLinks = false }: TwoLinesProps) => (
  <span className={`flex flex-col items-start wrap-anywhere ${areLinks ? "gap-1.5" : "gap-0.5"}`}>
    {first}
    {second && <span className="text-[13px] leading-4.5 text-gray-900">{second}</span>}
  </span>
);

const Actor = ({ actor, view }: { actor: AuditEntry["actor"]; view: AuditView }) => {
  const name = staffNameOf(actor);
  return (
    <TwoLines
      first={
        view.actorId === actor.id ? (
          name
        ) : (
          <Link
            href={viewHref({ ...view, actorId: actor.id, page: firstPage })}
            prefetch={false}
            title="Show only what they did"
            className="hover:underline"
          >
            {name}
          </Link>
        )
      }
      // With no name, their ID is all there is to go by.
      second={!actor.name && <CopyId id={actor.id} of="Staff" />}
    />
  );
};

const ReportAbout = ({ report, event }: { report: NonNullable<AuditEntry["report"]>; event: AuditEntry["event"] }) => (
  <TwoLines
    areLinks
    first={
      report.reason === null ? (
        "Deleted report"
      ) : (
        <Link href={`/reports/${report.id}`} prefetch={false} className="font-medium hover:underline">
          {report.reason === "UNKNOWN" ? "Report" : `${reasonLabels[report.reason]} Report`}
        </Link>
      )
    }
    // Everglow keeps the title of a deleted event on its reports, so this can lead to a page that says it is gone.
    second={
      event?.title ? (
        <EventLink id={event.id} title={event.title} />
      ) : (
        <>Deleted event {event && <CopyId id={event.id} of="Event" />}</>
      )
    }
  />
);

/** The one thing it was done to: a report, or else an event, or else an account. */
const About = ({ action, report, event, account }: AuditEntry) => {
  if (report) return <ReportAbout report={report} event={event} />;
  if (event?.title && action !== "EVENT_DELETED") return <EventLink id={event.id} title={event.title} />;
  if (event) return <span className="wrap-anywhere">{event.title ?? "Deleted event"}</span>;
  // The ID is in the next column.
  if (action === "ACCOUNT_DELETED" && account && !account.name && !account.username) return "Deleted account";
  return (
    account && (
      <TwoLines first={<AccountName person={account} />} second={account.name && <PersonLine person={account} />} />
    )
  );
};

const SubjectId = ({ report, event, account }: AuditEntry) => {
  if (report) return <CopyId id={report.id} of="Report" />;
  if (event) return <CopyId id={event.id} of="Event" />;
  return account && <CopyId id={account.id} of="Account" />;
};

const EntryRow = ({ entry, view }: { entry: AuditEntry; view: AuditView }) => (
  <TableRow>
    <RowHeader>
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{actionOf(entry)}</span>
        <EntryDetails entry={entry} />
      </span>
    </RowHeader>
    <Cell>
      <Actor actor={entry.actor} view={view} />
    </Cell>
    <Cell>
      <About {...entry} />
    </Cell>
    <Cell>
      <SubjectId {...entry} />
    </Cell>
    <Cell align="right" muted>
      <DateTime at={entry.createdAt} />
    </Cell>
  </TableRow>
);

const Empty = ({ view }: { view: AuditView }) => {
  if (view.page.number > 1) {
    return <EmptyState title="Nothing on This Page" description="The pages before it have entries." />;
  }
  if (!isFiltered(view)) {
    return <EmptyState title="Nothing Yet" description="What moderators do from now on shows up here." />;
  }
  return (
    <EmptyState title="No Matching Entries" description="Nothing here matches these filters.">
      <PageLink href="/audit-log">Clear Filters</PageLink>
    </EmptyState>
  );
};

export const AuditTable = async ({ entries, view }: { entries: Promise<AuditPage>; view: AuditView }) => {
  const { items, nextCursor } = await entries;

  return (
    <div className="flex flex-col gap-4">
      {items.length > 0 ? (
        <Table label="Audit Log" columns={columns} minWidth={MIN_WIDTH}>
          {items.map((entry) => (
            <EntryRow key={entry.id} entry={entry} view={view} />
          ))}
        </Table>
      ) : (
        <Empty view={view} />
      )}
      <Pagination
        label="Audit Log Pages"
        page={view.page}
        nextCursor={nextCursor}
        count={items.length}
        nouns={["entry", "entries"]}
        hrefOf={(page) => viewHref({ ...view, page })}
      />
    </div>
  );
};
