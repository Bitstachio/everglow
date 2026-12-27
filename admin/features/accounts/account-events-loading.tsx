"use client";

import { useParams, useSearchParams } from "next/navigation";
import { AccountEventTableSkeleton } from "@/features/accounts/account-event-table-skeleton";
import { AccountEventsFrame } from "@/features/accounts/account-events-frame";
import { readPage } from "@/lib/list-page";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const AccountEventsLoading = () => {
  const { accountId } = useParams<{ accountId: string }>();
  const params = useSearchParams();

  return (
    <AccountEventsFrame
      accountId={accountId}
      page={readPage({ page: params.get("page") ?? undefined, after: params.getAll("after") })}
    >
      <AccountEventTableSkeleton />
    </AccountEventsFrame>
  );
};
