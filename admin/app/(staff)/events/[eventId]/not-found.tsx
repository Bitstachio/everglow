import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

const EventNotFound = () => (
  <EmptyState heading="h1" title="Event Not Found" description="No event has this ID. It may have been deleted since.">
    <PageLink href="/events">View Events</PageLink>
  </EmptyState>
);

export default EventNotFound;
