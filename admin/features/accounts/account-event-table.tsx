import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { DateTime } from "@/components/ui/time";
import { columns, MIN_WIDTH } from "@/features/accounts/account-event-table-skeleton";
import { EventLink } from "@/features/events/event-link";
import { EventBadges, roleLabels } from "@/features/events/event-badges";
import type { AccountEventPage } from "@/lib/api/accounts";

/** The events an account is in, with its role in each. */
export const AccountEventTable = ({ events }: { events: AccountEventPage["items"] }) => (
  <Table label="Events" columns={columns} minWidth={MIN_WIDTH}>
    {events.map((event) => (
      <TableRow key={event.eventId}>
        <RowHeader>
          <EventLink id={event.eventId} title={event.title} />
        </RowHeader>
        <Cell>{roleLabels[event.accessLevel]}</Cell>
        <Cell>
          <EventBadges {...event} />
        </Cell>
        <Cell muted>
          <DateTime at={event.joinedAt} style="date" />
        </Cell>
      </TableRow>
    ))}
  </Table>
);
