import { Note } from "@/components/ui/note";
import { DateTime } from "@/components/ui/time";
import type { Account } from "@/lib/api/accounts";

/** What is going on with the account right now, before anything about its past. */
export const AccountNotes = ({ account: { suspendedAt, deletionStartedAt } }: { account: Account }) => (
  <>
    {suspendedAt && (
      <Note tone="red" title="Suspended">
        Since <DateTime at={suspendedAt} />. They can only see or delete their own account.
      </Note>
    )}
    {deletionStartedAt && (
      <Note tone="amber" title="Being Deleted">
        Since <DateTime at={deletionStartedAt} />. When it is done, the account can’t be found any more.
      </Note>
    )}
  </>
);
