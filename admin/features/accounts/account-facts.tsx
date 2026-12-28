import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { CopyId } from "@/components/ui/copy-id";
import { DetailsList } from "@/components/ui/details-list";
import { DateTime } from "@/components/ui/time";
import { isOwn } from "@/features/accounts/describe-account";
import type { Account } from "@/lib/api/accounts";
import { formatCount } from "@/lib/format-count";

const people = (count: number) => `${formatCount(count)} ${count === 1 ? "person" : "people"}`;

const termsOf = ({ termsAcceptedAt, username }: Account): ReactNode => {
  if (termsAcceptedAt) return <DateTime at={termsAcceptedAt} style="date" />;
  return username ? "Before the date was kept" : "Not yet";
};

export const AccountFacts = ({ account }: { account: Account }) => {
  const isYou = isOwn(account);

  return (
    <Card title="Account">
      <DetailsList
        details={[
          { label: "Account ID", value: <CopyId id={account.id} of="Account" /> },
          { label: "Terms Accepted", value: termsOf(account) },
          {
            label: "Blocked",
            value: isYou ? people(account.blocksMade) : `${people(account.blocksMade)}, not counting you`,
          },
          {
            label: "Blocked By",
            value: isYou
              ? "Not shown, because this is your own account. Nobody is told that someone blocked them."
              : people(account.blocksReceived ?? 0),
          },
          { label: "Event Bans", value: formatCount(account.eventBanCount) },
        ]}
      />
    </Card>
  );
};
