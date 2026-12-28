import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAtWhenReady } from "@/components/ui/loaded-at-when-ready";
import { AccountTable } from "@/features/accounts/account-table";
import { AccountTableSkeleton } from "@/features/accounts/account-table-skeleton";
import { readView, viewFilters, viewHref } from "@/features/accounts/account-view";
import { AccountsFrame } from "@/features/accounts/accounts-frame";
import { type AccountPage, listAccounts } from "@/lib/api/accounts";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Accounts" };

const nobody: AccountPage = { items: [], nextCursor: null };

const AccountsPage = async ({ searchParams }: PageProps<"/accounts">) => {
  await requireStaff();
  const view = readView(await searchParams);
  // A new key for each view, so the old accounts never stand under a new search while it loads.
  const key = viewHref(view);
  const filters = viewFilters(view);
  const accounts = filters ? listAccounts(filters) : Promise.resolve(nobody);

  return (
    <AccountsFrame view={view} loadedAt={<LoadedAtWhenReady key={key} data={accounts} />}>
      <LoadBoundary key={key} what="The accounts">
        <Suspense fallback={<AccountTableSkeleton />}>
          <AccountTable accounts={accounts} view={view} />
        </Suspense>
      </LoadBoundary>
    </AccountsFrame>
  );
};

export default AccountsPage;
