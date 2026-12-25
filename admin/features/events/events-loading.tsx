"use client";

import { useSearchParams } from "next/navigation";
import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { EventTableSkeleton } from "@/features/events/event-table-skeleton";
import { readView } from "@/features/events/event-view";
import { EventsFrame } from "@/features/events/events-frame";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const EventsLoading = () => {
  const params = useSearchParams();
  const view = readView({ ...Object.fromEntries(params), after: params.getAll("after") });

  return (
    <EventsFrame view={view} loadedAt={<LoadedAtSkeleton />}>
      <EventTableSkeleton />
    </EventsFrame>
  );
};
