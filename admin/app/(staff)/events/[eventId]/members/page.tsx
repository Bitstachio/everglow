import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { EventMemberList } from "@/features/events/event-member-list";
import { MemberTableSkeleton } from "@/features/events/member-table-skeleton";
import { EventMembersFrame, eventMembersHref } from "@/features/events/event-members-frame";
import { listEventMembers } from "@/lib/api/events";
import { orNotFound } from "@/lib/api/or-not-found";
import { requireStaff } from "@/lib/auth/staff";
import { cursorOf, readPage } from "@/lib/list-page";
import { readId } from "@/lib/read-id";

export const metadata: Metadata = { title: "Members of an Event" };

const EventMembersPage = async ({ params, searchParams }: PageProps<"/events/[eventId]/members">) => {
  await requireStaff();
  const eventId = readId((await params).eventId);
  if (!eventId) notFound();
  const page = readPage(await searchParams);
  const members = orNotFound(listEventMembers(eventId, cursorOf(page)));

  return (
    <EventMembersFrame eventId={eventId} page={page}>
      <LoadBoundary key={eventMembersHref(eventId, page)} what="The members">
        <Suspense fallback={<MemberTableSkeleton />}>
          <EventMemberList eventId={eventId} members={members} page={page} />
        </Suspense>
      </LoadBoundary>
    </EventMembersFrame>
  );
};

export default EventMembersPage;
