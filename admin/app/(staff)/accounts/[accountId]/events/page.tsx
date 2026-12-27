import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { AccountEventList } from "@/features/accounts/account-event-list";
import { AccountEventTableSkeleton } from "@/features/accounts/account-event-table-skeleton";
import { AccountEventsFrame, accountEventsHref } from "@/features/accounts/account-events-frame";
import { listAccountEvents } from "@/lib/api/accounts";
import { orNotFound } from "@/lib/api/or-not-found";
import { requireStaff } from "@/lib/auth/staff";
import { cursorOf, readPage } from "@/lib/list-page";
import { readId } from "@/lib/read-id";

export const metadata: Metadata = { title: "Events of an Account" };

const AccountEventsPage = async ({ params, searchParams }: PageProps<"/accounts/[accountId]/events">) => {
  await requireStaff();
  const accountId = readId((await params).accountId);
  if (!accountId) notFound();
  const page = readPage(await searchParams);
  const events = orNotFound(listAccountEvents(accountId, cursorOf(page)));

  return (
    <AccountEventsFrame accountId={accountId} page={page}>
      <LoadBoundary key={accountEventsHref(accountId, page)} what="The events">
        <Suspense fallback={<AccountEventTableSkeleton />}>
          <AccountEventList accountId={accountId} events={events} page={page} />
        </Suspense>
      </LoadBoundary>
    </AccountEventsFrame>
  );
};

export default AccountEventsPage;
