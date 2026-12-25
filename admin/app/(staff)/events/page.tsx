import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAtWhenReady } from "@/components/ui/loaded-at-when-ready";
import { EventTable } from "@/features/events/event-table";
import { EventTableSkeleton } from "@/features/events/event-table-skeleton";
import { readView, viewFilters, viewHref } from "@/features/events/event-view";
import { EventsFrame } from "@/features/events/events-frame";
import { type EventPage, listEvents } from "@/lib/api/events";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Events" };

const nothing: EventPage = { items: [], nextCursor: null };

const EventsPage = async ({ searchParams }: PageProps<"/events">) => {
  await requireStaff();
  const view = readView(await searchParams);
  // A new key for each view, so the old events never stand under a new search while it loads.
  const key = viewHref(view);
  const filters = viewFilters(view);
  const events = filters ? listEvents(filters) : Promise.resolve(nothing);

  return (
    <EventsFrame view={view} loadedAt={<LoadedAtWhenReady key={key} data={events} />}>
      <LoadBoundary key={key} what="The events">
        <Suspense fallback={<EventTableSkeleton />}>
          <EventTable events={events} view={view} />
        </Suspense>
      </LoadBoundary>
    </EventsFrame>
  );
};

export default EventsPage;
