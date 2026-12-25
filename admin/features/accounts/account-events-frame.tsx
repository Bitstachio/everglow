import type { ReactNode } from "react";
import { CopyId } from "@/components/ui/copy-id";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { type ListPage, writePage } from "@/lib/list-page";

export const accountEventsHref = (accountId: string, page: ListPage) => {
  const params = new URLSearchParams();
  writePage(params, page);
  return `/accounts/${accountId}/events${params.size ? `?${params}` : ""}`;
};

type AccountEventsFrameProps = { accountId: string; page: ListPage; children: ReactNode };

/** Everything on the page that the address alone decides, so that it is there before the events are. */
export const AccountEventsFrame = ({ accountId, page, children }: AccountEventsFrameProps) => (
  <>
    <PageHeader
      back={{ href: `/accounts/${accountId}`, label: "Account" }}
      title="Events of This Account"
      description={
        // Not the name: asking for it would be logged as opening the account once more.
        <>
          All events they are in, closed ones too, the last joined first. Account ID:{" "}
          <CopyId id={accountId} of="Account" />
        </>
      }
    />
    <PageStatus page={page} />
    {children}
  </>
);
