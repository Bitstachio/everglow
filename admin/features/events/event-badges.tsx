import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { AccountEventPage } from "@/lib/api/accounts";

type Event = AccountEventPage["items"][number];

const galleries: Record<Event["galleryState"], [string, BadgeTone]> = {
  UPCOMING: ["Upcoming", "gray"],
  OPEN: ["Open", "blue"],
  CLOSED: ["Closed", "gray"],
  UNKNOWN: ["Unknown", "gray"],
};

/** Whether an event takes photos now, and whether moderators stopped it, which matters more. */
export const EventBadges = ({ status, galleryState }: Pick<Event, "status" | "galleryState">) => {
  const [gallery, tone] = galleries[galleryState];
  return (
    <span className="flex flex-wrap gap-1.5">
      {status === "SUSPENDED" && <Badge tone="red">Suspended</Badge>}
      {status === "UNDER_REVIEW" && <Badge tone="amber">Under Review</Badge>}
      <Badge tone={tone}>{gallery}</Badge>
    </span>
  );
};

export const roleLabels: Record<Event["accessLevel"], string> = {
  ORGANIZER: "Organizer",
  PARTICIPANT: "Participant",
  VIEWER: "Viewer",
  UNKNOWN: "Unknown",
};
