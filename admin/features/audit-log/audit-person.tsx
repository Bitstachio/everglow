import Link from "next/link";
import { CopyId } from "@/components/ui/copy-id";
import type { AuditEntry } from "@/lib/api/audit-log";

type Person = NonNullable<AuditEntry["account"]>;

/** Who did it. Staff aren't accounts of the app: they have no username and no page to lead to. */
export const staffNameOf = ({ name }: AuditEntry["actor"]) => name ?? "Unknown staff member";

/** Without a name the API doesn't say which of the two it is, so neither can this. */
const nameOf = ({ name, username }: Person) => name ?? (username ? `@${username}` : "Deleted or unfinished account");

/** The name, leading to the account. Never fetched ahead: opening an account is logged. */
export const AccountName = ({ person }: { person: Person }) =>
  person.name || person.username ? (
    <Link href={`/accounts/${person.id}`} prefetch={false} className="font-medium hover:underline">
      {nameOf(person)}
    </Link>
  ) : (
    nameOf(person)
  );

/** The line under someone's name. With no name left, their ID is all there is to go by. */
export const PersonLine = ({ person: { id, name, username } }: { person: Person }) =>
  name || username ? name && username && <>@{username}</> : <CopyId id={id} of="Account" />;
