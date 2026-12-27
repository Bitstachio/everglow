"use client";

import { useSearchParams } from "next/navigation";
import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { AccountTableSkeleton } from "@/features/accounts/account-table-skeleton";
import { readView } from "@/features/accounts/account-view";
import { AccountsFrame } from "@/features/accounts/accounts-frame";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const AccountsLoading = () => {
  const params = useSearchParams();
  const view = readView({ ...Object.fromEntries(params), after: params.getAll("after") });

  return (
    <AccountsFrame view={view} loadedAt={<LoadedAtSkeleton />}>
      <AccountTableSkeleton />
    </AccountsFrame>
  );
};
