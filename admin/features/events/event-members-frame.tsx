import type { ReactNode } from "react";
import { CopyId } from "@/components/ui/copy-id";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { type ListPage, writePage } from "@/lib/list-page";

export const eventMembersHref = (eventId: string, page: ListPage) => {
  const params = new URLSearchParams();
  writePage(params, page);
  return `/events/${eventId}/members${params.size ? `?${params}` : ""}`;
};

type EventMembersFrameProps = { eventId: string; page: ListPage; children: ReactNode };

/** Everything on the page that the address alone decides, so that it is there before the members are. */
export const EventMembersFrame = ({ eventId, page, children }: EventMembersFrameProps) => (
  <>
    <PageHeader
      back={{ href: `/events/${eventId}`, label: "Event" }}
      title="Members of This Event"
      description={
        // Not the title: asking for it would be logged as opening the event once more.
        <>
          Everyone in it, in every role. The first to join comes first. Event ID: <CopyId id={eventId} of="Event" />
        </>
      }
    />
    <PageStatus page={page} />
    {children}
  </>
);
