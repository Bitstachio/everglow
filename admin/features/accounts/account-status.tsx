import { Badge } from "@/components/ui/badge";
import type { AccountListItem } from "@/lib/api/accounts";

type Status = Pick<AccountListItem, "suspendedAt" | "deletionStartedAt">;

/** An account can be both suspended and on its way out. */
export const AccountStatus = ({ suspendedAt, deletionStartedAt }: Status) => (
  <span className="flex flex-wrap gap-1.5">
    {suspendedAt && <Badge tone="red">Suspended</Badge>}
    {deletionStartedAt && <Badge tone="amber">Being Deleted</Badge>}
    {!suspendedAt && !deletionStartedAt && <Badge tone="green">Active</Badge>}
  </span>
);
