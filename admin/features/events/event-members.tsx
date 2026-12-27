import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MemberTable } from "@/features/events/member-table";
import type { EventDetail } from "@/lib/api/events";
import { formatCount } from "@/lib/format-count";

export const EventMembers = ({ event: { id, usage, members } }: { event: EventDetail }) => (
  <Card
    title="Members"
    description={
      members.nextCursor
        ? `The first ${members.items.length} of ${formatCount(usage.members)} to join.`
        : "The first to join comes first."
    }
    action={members.nextCursor && <PageLink href={`/events/${id}/members`}>View All Members</PageLink>}
  >
    {members.items.length > 0 ? (
      <MemberTable members={members.items} />
    ) : (
      <p className="text-gray-900">Nobody is in this event.</p>
    )}
  </Card>
);
