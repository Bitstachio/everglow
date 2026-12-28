import Link from "next/link";
import { nameOf } from "@/features/accounts/describe-account";

type AccountLinkProps = { id: string; name: string | null };

/** Someone's name, leading to their account. Never fetched ahead: opening one is logged under the moderator's name. */
export const AccountLink = ({ id, name }: AccountLinkProps) => (
  <Link href={`/accounts/${id}`} prefetch={false} className="font-medium wrap-anywhere hover:underline">
    {nameOf({ name })}
  </Link>
);
