import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { EventLink } from "@/features/events/event-link";
import { formatMembers } from "@/features/events/describe-event";
import { EventBadges } from "@/features/events/event-badges";
import { columns, MIN_WIDTH } from "@/features/events/event-table-skeleton";
import { type EventView, isFiltered, viewHref } from "@/features/events/event-view";
import { GalleryEnd } from "@/features/events/gallery-end";
import type { EventListItem, EventPage } from "@/lib/api/events";
import { formatStorage } from "@/lib/storage";
import { serverNow } from "@/lib/time";
import { formatCount } from "@/lib/format-count";

const organizerOf = ({ organizer }: EventListItem) =>
  organizer ? (organizer.name ?? (organizer.username ? `@${organizer.username}` : "No name yet")) : "No organizer";

const EventRow = ({ event, now }: { event: EventListItem; now: number }) => {
  const { title, limits, usage, openReportCount } = event;
  return (
    <TableRow>
      <RowHeader>
        <span className="flex flex-col items-start gap-0.5 wrap-anywhere">
          <EventLink id={event.id} title={title} />
          <span className="text-[13px] leading-4.5 text-gray-900">{organizerOf(event)}</span>
        </span>
      </RowHeader>
      <Cell>
        <EventBadges {...event} />
      </Cell>
      <Cell>
        <span className="tabular-nums">{formatMembers(usage, limits)}</span>
      </Cell>
      <Cell>
        <span className="tabular-nums">{formatStorage(usage.storageBytes, limits.storageBytes)}</span>
      </Cell>
      <Cell align="right">{formatCount(openReportCount)}</Cell>
      <Cell muted>
        <GalleryEnd event={event} now={now} />
      </Cell>
    </TableRow>
  );
};

const Empty = ({ view }: { view: EventView }) => {
  if (view.page.number > 1) {
    return <EmptyState title="Nothing on This Page" description="The pages before it may still have events." />;
  }
  if (!isFiltered(view)) return <EmptyState title="No Events" description="Nobody has made an event yet." />;
  return (
    <EmptyState
      title="No Matching Events"
      description={
        view.search
          ? "Search for a part of the title, or a whole event ID. A deleted event isn’t found."
          : "No event matches these filters."
      }
    >
      <PageLink href="/events">Clear Filters</PageLink>
    </EmptyState>
  );
};

export const EventTable = async ({ events, view }: { events: Promise<EventPage>; view: EventView }) => {
  const { items, nextCursor } = await events;
  const now = serverNow();

  return (
    <div className="flex flex-col gap-4">
      {items.length > 0 ? (
        <Table label="Events" columns={columns} minWidth={MIN_WIDTH}>
          {items.map((event) => (
            <EventRow key={event.id} event={event} now={now} />
          ))}
        </Table>
      ) : (
        <Empty view={view} />
      )}
      <Pagination
        label="Event Pages"
        page={view.page}
        nextCursor={nextCursor}
        count={items.length}
        nouns={["event", "events"]}
        hrefOf={(page) => viewHref({ ...view, page })}
      />
    </div>
  );
};
