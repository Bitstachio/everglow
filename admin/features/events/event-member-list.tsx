import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { MemberTable } from "@/features/events/member-table";
import { eventMembersHref } from "@/features/events/event-members-frame";
import type { EventMemberPage } from "@/lib/api/events";
import type { ListPage } from "@/lib/list-page";

type EventMemberListProps = {
  eventId: string;
  /** Null when there is no such event. */
  members: Promise<EventMemberPage | null>;
  page: ListPage;
};

export const EventMemberList = async ({ eventId, members, page }: EventMemberListProps) => {
  const loaded = await members;
  if (!loaded) notFound();
  const { items, nextCursor } = loaded;

  return (
    <div className="flex flex-col gap-4">
      {items.length > 0 ? (
        <MemberTable members={items} />
      ) : (
        <EmptyState
          title={page.number > 1 ? "Nothing on This Page" : "No Members"}
          description={page.number > 1 ? "The pages before it may still have members." : "Nobody is in this event."}
        />
      )}
      <Pagination
        label="Member Pages"
        page={page}
        nextCursor={nextCursor}
        count={items.length}
        nouns={["member", "members"]}
        hrefOf={(to) => eventMembersHref(eventId, to)}
      />
    </div>
  );
};
