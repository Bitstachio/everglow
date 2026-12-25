import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { AccountEventTable } from "@/features/accounts/account-event-table";
import { accountEventsHref } from "@/features/accounts/account-events-frame";
import type { AccountEventPage } from "@/lib/api/accounts";
import type { ListPage } from "@/lib/list-page";

type AccountEventListProps = {
  accountId: string;
  /** Null when there is no such account. */
  events: Promise<AccountEventPage | null>;
  page: ListPage;
};

export const AccountEventList = async ({ accountId, events, page }: AccountEventListProps) => {
  const loaded = await events;
  if (!loaded) notFound();
  const { items, nextCursor } = loaded;

  return (
    <div className="flex flex-col gap-4">
      {items.length > 0 ? (
        <AccountEventTable events={items} />
      ) : (
        <EmptyState
          title={page.number > 1 ? "Nothing on This Page" : "No Events"}
          description={page.number > 1 ? "The pages before it may still have events." : "They aren’t in any event."}
        />
      )}
      <Pagination
        label="Event Pages"
        page={page}
        nextCursor={nextCursor}
        count={items.length}
        nouns={["event", "events"]}
        hrefOf={(to) => accountEventsHref(accountId, to)}
      />
    </div>
  );
};
