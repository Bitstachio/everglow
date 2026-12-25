import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { DateTime } from "@/components/ui/time";
import { AccountLink } from "@/features/accounts/account-link";
import { AccountStatus } from "@/features/accounts/account-status";
import { usernameOf } from "@/features/accounts/describe-account";
import { roleLabels } from "@/features/events/event-badges";
import { columns, MIN_WIDTH } from "@/features/events/member-table-skeleton";
import type { EventMemberPage } from "@/lib/api/events";

/** The people in an event, with their role in it. */
export const MemberTable = ({ members }: { members: EventMemberPage["items"] }) => (
  <Table label="Members" columns={columns} minWidth={MIN_WIDTH}>
    {members.map((member) => (
      <TableRow key={member.userId}>
        <RowHeader>
          <span className="flex flex-col items-start gap-0.5 wrap-anywhere">
            <AccountLink id={member.userId} name={member.name} />
            <span className="text-[13px] leading-4.5 text-gray-900">{usernameOf(member)}</span>
          </span>
        </RowHeader>
        <Cell>
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            {roleLabels[member.accessLevel]}
            {/* Only what is out of the ordinary. */}
            {(member.suspendedAt || member.deletionStartedAt) && <AccountStatus {...member} />}
          </span>
        </Cell>
        <Cell muted>
          <DateTime at={member.joinedAt} style="date" />
        </Cell>
      </TableRow>
    ))}
  </Table>
);
