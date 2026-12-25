import { EventLink } from "@/features/events/event-link";
import type { ReportListItem } from "@/lib/api/reports";

/** The event a report is about, leading to its page. A report keeps the title of an event that is gone. */
export const ReportedEvent = ({
  report: { eventId, eventTitle },
}: {
  report: Pick<ReportListItem, "eventId" | "eventTitle">;
}) =>
  eventId ? (
    <EventLink id={eventId} title={eventTitle} />
  ) : (
    <span className="wrap-anywhere">{eventTitle} (deleted)</span>
  );
