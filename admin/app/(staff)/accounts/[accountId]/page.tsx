import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DateTime } from "@/components/ui/time";
import { AccountActions } from "@/features/accounts/account-actions";
import { AccountBans } from "@/features/accounts/account-bans";
import {
  deletionOf,
  describePerson,
  LIFTING,
  pictureRemovalOf,
  shortName,
  suspensionOf,
} from "@/features/accounts/account-changes";
import { AccountEvents } from "@/features/accounts/account-events";
import { AccountFacts } from "@/features/accounts/account-facts";
import { AccountFigures } from "@/features/accounts/account-figures";
import { AccountNotes } from "@/features/accounts/account-notes";
import { AccountPicture } from "@/features/accounts/account-picture";
import { AccountStatus } from "@/features/accounts/account-status";
import { isOwn, nameOf, usernameOf } from "@/features/accounts/describe-account";
import { getAccount } from "@/lib/api/accounts";
import { orNotFound } from "@/lib/api/or-not-found";
import { requireStaff } from "@/lib/auth/staff";
import { confirmWord } from "@/lib/confirm-word";
import { readId } from "@/lib/read-id";

/** For the changes, which run as this page's own actions: the API gets 30 seconds to make one. */
export const maxDuration = 60;

// Not the person's name: a title stays in the browser's history.
export const metadata: Metadata = { title: "Account" };

const AccountPage = async ({ params }: PageProps<"/accounts/[accountId]">) => {
  await requireStaff();
  const accountId = readId((await params).accountId);
  const account = accountId && (await orNotFound(getAccount(accountId)));
  if (!account) notFound();

  return (
    <>
      <PageHeader
        back={{ href: "/accounts", label: "Accounts" }}
        title={nameOf(account)}
        description={
          <>
            {usernameOf(account)} · Joined <DateTime at={account.createdAt} style="date" />
          </>
        }
        actions={
          // Everglow lets nobody suspend or delete a moderator, themselves included. It doesn't say who else is one.
          isOwn(account) ? (
            <AccountStatus {...account} />
          ) : (
            <AccountActions
              key={account.id}
              userId={account.id}
              suspendedAt={account.suspendedAt}
              person={describePerson(account)}
              name={shortName(account)}
              suspension={suspensionOf(account)}
              lifting={LIFTING}
              deletion={
                account.deletionStartedAt
                  ? null
                  : { texts: deletionOf(account), finalWord: confirmWord(account.username, "Delete Account") }
              }
            >
              <AccountStatus {...account} />
            </AccountActions>
          )
        }
      />
      <AccountNotes account={account} />
      <AccountFigures account={account} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
          <AccountEvents account={account} />
          <AccountBans account={account} />
        </div>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
          <AccountFacts account={account} />
          <AccountPicture
            key={account.id}
            userId={account.id}
            pictureVersion={account.pictureVersion}
            person={describePerson(account)}
            name={shortName(account)}
            removal={isOwn(account) ? null : pictureRemovalOf(account)}
          />
        </div>
      </div>
    </>
  );
};

export default AccountPage;
