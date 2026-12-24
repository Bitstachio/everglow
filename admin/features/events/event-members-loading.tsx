"use client";

import { useParams, useSearchParams } from "next/navigation";
import { MemberTableSkeleton } from "@/features/events/member-table-skeleton";
import { EventMembersFrame } from "@/features/events/event-members-frame";
import { readPage } from "@/lib/list-page";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const EventMembersLoading = () => {
  const { eventId } = useParams<{ eventId: string }>();
  const params = useSearchParams();

  return (
    <EventMembersFrame
      eventId={eventId}
      page={readPage({ page: params.get("page") ?? undefined, after: params.getAll("after") })}
    >
      <MemberTableSkeleton />
    </EventMembersFrame>
  );
};
