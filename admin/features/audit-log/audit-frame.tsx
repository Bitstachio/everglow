import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { LinkMenu } from "@/components/ui/link-menu";
import { Note } from "@/components/ui/note";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { actionLabels } from "@/features/audit-log/action-labels";
import { type AuditView, type Since, viewHref } from "@/features/audit-log/audit-view";
import type { AdminAuditAction } from "@/lib/api/generated";
import { firstPage } from "@/lib/list-page";

const sinceLabels: Record<Since, string> = {
  day: "Last 24 Hours",
  week: "Last 7 Days",
  month: "Last 30 Days",
  year: "Last Year",
};

/** The address has only their ID, so their name comes with the entries. */
export const SOMEONE = "one person";

type AuditFrameProps = {
  view: AuditView;
  /** Whose entries these are, when it is one person's. */
  who: ReactNode;
  /** Says when the entries were loaded. */
  loadedAt: ReactNode;
  /** The entries. */
  children: ReactNode;
};

/** Everything on the page that the address alone decides, so that it is there before the entries are. */
export const AuditFrame = ({ view, who, loadedAt, children }: AuditFrameProps) => {
  const href = (change: Partial<AuditView>) => viewHref({ ...view, page: firstPage, ...change });

  const menu = <K extends "action" | "since">(key: K, label: string, any: string, labels: Record<string, string>) => {
    const value = view[key];
    return (
      <LinkMenu
        label={label}
        value={value ? labels[value]! : any}
        items={[
          { label: any, href: href({ [key]: null }), current: value === null },
          ...Object.entries(labels).map(([choice, name]) => ({
            label: name,
            href: href({ [key]: choice as AdminAuditAction | Since }),
            current: value === choice,
          })),
        ]}
      />
    );
  };

  return (
    <>
      <PageHeader
        title="Audit Log"
        description="What moderators and admins did to reports, events and accounts, newest first. Nobody can edit or delete an entry."
      />
      <div className="flex flex-col gap-4">
        <PageStatus page={view.page} />
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-wrap gap-2">
            {menu("action", "Action", "Any Action", actionLabels)}
            {menu("since", "Time", "Any Time", sinceLabels)}
          </div>
          {loadedAt}
        </div>
        {view.actorId && (
          <Note action={<PageLink href={href({ actorId: null })}>Show Everyone</PageLink>}>Only what {who} did.</Note>
        )}
        {children}
      </div>
    </>
  );
};
