import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { SearchField } from "@/components/ui/search-field";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { SwitchLinks } from "@/components/ui/tab-links";
import { newIssueHref } from "@/features/work/describe-issue";
import {
  isNarrowed,
  issuesHref,
  type IssueView,
  type Layout,
  layoutPath,
  unfiltered,
  viewParams,
} from "@/features/work/issue-view";
import { firstPage } from "@/lib/list-page";

const about: Record<Layout, string> = {
  list: "Everything the team is working on.",
  board: "Everything the team is working on. Drag a card to change its status, or use its menu.",
};

export const MenusSkeleton = () => (
  <Loading label="Loading Filters">
    <div className="flex flex-wrap gap-2">
      {["w-34", "w-31", "w-28", "w-30"].map((width) => (
        <Skeleton key={width} className={`h-9! pointer-coarse:h-11! ${width}`} />
      ))}
    </div>
  </Loading>
);

type IssuesFrameProps = {
  view: IssueView;
  /** The filters with choices that come from the tracker. */
  menus: ReactNode;
  /** The issues. */
  children: ReactNode;
};

/** Everything around the issues that the address alone decides, so that it is there before they are. */
export const IssuesFrame = ({ view, menus, children }: IssuesFrameProps) => {
  const { q: _q, ...keep } = viewParams(view);
  const layoutLink = (layout: Layout, label: string) => ({
    label,
    // The board has no pages and shows every status, so going there leaves those behind.
    href: view.layout === layout ? issuesHref(view) : issuesHref({ ...view, layout, status: null, page: firstPage }),
    current: view.layout === layout,
  });

  return (
    <>
      <PageHeader
        title="Issues"
        description={about[view.layout]}
        actions={
          <>
            <SwitchLinks label="Show As" items={[layoutLink("list", "List"), layoutLink("board", "Board")]} />
            <PageLink variant="primary" href={newIssueHref()}>
              New Issue
            </PageLink>
          </>
        }
      />
      <PageStatus page={view.page} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          // Starts over when the search changes in another way, such as by the back button.
          key={view.search}
          action={layoutPath(view)}
          name="q"
          label="Search issues"
          placeholder="Issue key, title or text"
          defaultValue={view.search ?? undefined}
          keep={keep}
        />
        {menus}
        {isNarrowed(view) && (
          <PageLink variant="tertiary" href={issuesHref({ ...view, ...unfiltered })}>
            Clear Filters
          </PageLink>
        )}
      </div>
      {children}
    </>
  );
};
