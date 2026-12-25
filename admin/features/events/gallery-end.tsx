import { TimeUntil } from "@/components/ui/time";
import { EventDay } from "@/features/events/event-day";
import type { EventListItem } from "@/lib/api/events";

type GalleryEndProps = {
  event: Pick<EventListItem, "galleryState" | "galleryOpensAt" | "galleryClosesAt" | "timezone">;
  now: number;
};

/** What the gallery does next: it opens, it closes, or it has closed. */
export const GalleryEnd = ({ event, now }: GalleryEndProps) => {
  const { galleryState, galleryOpensAt, galleryClosesAt, timezone } = event;
  if (galleryState === "UPCOMING") {
    return (
      <>
        Opens <EventDay at={galleryOpensAt} timeZone={timezone} />
      </>
    );
  }
  if (!galleryClosesAt) return "Never";
  return galleryState === "OPEN" ? (
    <TimeUntil at={galleryClosesAt} now={now} />
  ) : (
    <EventDay at={galleryClosesAt} timeZone={timezone} />
  );
};
