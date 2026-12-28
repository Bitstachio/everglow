import { Card } from "@/components/ui/card";
import { Cell, type Column, RowHeader, Table, TableRow } from "@/components/ui/table";
import { DateTime } from "@/components/ui/time";
import { EventLink } from "@/features/events/event-link";
import type { Account } from "@/lib/api/accounts";
import { formatCount } from "@/lib/format-count";

const columns: Column[] = [
  { label: "Event", width: "w-[72%]" },
  { label: "Removed", width: "w-[28%]" },
];

/** Nothing for the many accounts that were never removed from an event. */
export const AccountBans = ({ account: { eventBans, eventBanCount } }: { account: Account }) =>
  eventBans.length > 0 && (
    <Card
      title="Event Bans"
      description={
        eventBanCount > eventBans.length
          ? `They were removed from ${formatCount(eventBanCount)} events and can’t join them again. These are the last ${eventBans.length}.`
          : "They were removed from these and can’t join them again."
      }
    >
      <Table label="Event Bans" columns={columns} minWidth="min-w-100">
        {eventBans.map(({ eventId, title, bannedAt }) => (
          <TableRow key={eventId}>
            <RowHeader>
              <EventLink id={eventId} title={title} />
            </RowHeader>
            <Cell muted>
              <DateTime at={bannedAt} style="date" />
            </Cell>
          </TableRow>
        ))}
      </Table>
    </Card>
  );
