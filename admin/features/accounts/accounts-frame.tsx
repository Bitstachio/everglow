import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { LinkMenu } from "@/components/ui/link-menu";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { SearchField } from "@/components/ui/search-field";
import { type AccountView, isFiltered, type StatusFilter, viewHref } from "@/features/accounts/account-view";
import { firstPage } from "@/lib/list-page";

const statusLabels: [StatusFilter | null, string][] = [
  [null, "Any Status"],
  ["active", "Active"],
  ["suspended", "Suspended"],
  ["deleting", "Being Deleted"],
];

type AccountsFrameProps = {
  view: AccountView;
  /** Says when the accounts were loaded. */
  loadedAt: ReactNode;
  /** The accounts. */
  children: ReactNode;
};

/** Everything on the page that the address alone decides, so that it is there before the accounts are. */
export const AccountsFrame = ({ view, loadedAt, children }: AccountsFrameProps) => (
  <>
    <PageHeader
      title="Accounts"
      description="Everyone with an Everglow account, newest first. Email addresses are never shown here."
      actions={loadedAt}
    />
    <div className="flex flex-col gap-4">
      <PageStatus page={view.page} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          // Starts over when the search changes in another way, such as by the back button.
          key={view.search}
          action="/accounts"
          name="q"
          label="Search accounts"
          placeholder="Username or account ID"
          defaultValue={view.search ?? undefined}
          keep={view.status ? { status: view.status } : {}}
        />
        <LinkMenu
          label="Status"
          value={statusLabels.find(([status]) => status === view.status)![1]}
          items={statusLabels.map(([status, label]) => ({
            label,
            href: viewHref({ ...view, status, page: firstPage }),
            current: status === view.status,
          }))}
        />
        {isFiltered(view) && (
          <PageLink variant="tertiary" href="/accounts">
            Clear Filters
          </PageLink>
        )}
      </div>
      {children}
    </div>
  </>
);
