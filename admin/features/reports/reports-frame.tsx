import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { LinkMenu } from "@/components/ui/link-menu";
import { Note } from "@/components/ui/note";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { SearchField } from "@/components/ui/search-field";
import { TabLinks } from "@/components/ui/tab-links";
import { reasonLabels } from "@/features/reports/describe-report";
import {
  isFiltered,
  keptBySearch,
  type ReportView,
  type Tab,
  viewHref,
  withoutFilters,
} from "@/features/reports/report-view";
import { firstPage } from "@/lib/list-page";

const LIMITS = "The goal is 24 hours in this queue; an intimate image has a legal limit of 48 hours from filing.";

const aboutOf = ({ tab, isOldestFirst }: ReportView) => {
  if (tab === "organizers") {
    return "Event organizers are handling these. Any report still open after 24 hours moves to the platform queue by itself.";
  }
  if (tab === "closed") {
    return "Decided, or ended without a verdict, the last one closed first. Closed reports and their evidence are deleted after one year, unless a hold is set.";
  }
  return isOldestFirst
    ? `Yours to decide, the first one filed first. ${LIMITS}`
    : `Yours to decide. Intimate images and child safety come first, then whatever has the least time left. ${LIMITS}`;
};

const tabs: [Tab, string][] = [
  ["platform", "Platform"],
  ["organizers", "Organizers"],
  ["closed", "Closed"],
];

const reasonChoices = Object.entries(reasonLabels) as [NonNullable<ReportView["reason"]>, string][];

const outcomeChoices: [NonNullable<ReportView["outcome"]>, string][] = [
  ["upheld", "Upheld"],
  ["dismissed", "Dismissed"],
  ["no-verdict", "No Verdict"],
];

const queueChoices: [NonNullable<ReportView["closedIn"]>, string][] = [
  ["platform", "Closed in Platform"],
  ["organizers", "Closed in Organizers"],
];

type ReportsFrameProps = {
  view: ReportView;
  /** Says when the reports were loaded. */
  loadedAt: ReactNode;
  /** The reports. */
  children: ReactNode;
};

/** Everything on the reports page that the address alone decides, so that it is there before the reports are. */
export const ReportsFrame = ({ view, loadedAt, children }: ReportsFrameProps) => {
  const href = (change: Partial<ReportView>) => viewHref({ ...view, page: firstPage, ...change });

  const menu = <K extends keyof ReportView>(key: K, label: string, choices: [ReportView[K], string][]) => (
    <LinkMenu
      label={label}
      value={choices.find(([value]) => value === view[key])![1]}
      items={choices.map(([value, name]) => ({
        label: name,
        href: href({ [key]: value }),
        current: value === view[key],
      }))}
    />
  );

  return (
    <>
      <PageHeader
        title="Reports"
        description="Photos, members and events that people on Everglow have reported."
        actions={loadedAt}
      />
      <div className="flex flex-col gap-4">
        <TabLinks
          label="Queue"
          items={tabs.map(([tab, label]) => ({ label, href: href({ tab }), current: tab === view.tab }))}
        />
        <p className="text-pretty text-gray-900">{aboutOf(view)}</p>
        <PageStatus page={view.page} />
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            // Starts over when the search changes in another way, such as by the back button.
            key={view.search}
            action="/reports"
            name="q"
            label="Search reports by event title, or open one by its ID"
            placeholder="Event title or report ID"
            defaultValue={view.search ?? undefined}
            keep={keptBySearch(view)}
          />
          {menu("reason", "Reason", [[null, "Any Reason"], ...reasonChoices])}
          {view.tab === "platform" &&
            menu("isOldestFirst", "Order", [
              [false, "Least Time Left"],
              [true, "Oldest First"],
            ])}
          {view.tab === "closed" && (
            <>
              {menu("outcome", "Outcome", [[null, "Any Outcome"], ...outcomeChoices])}
              {menu("closedIn", "Closed In", [[null, "Any Queue"], ...queueChoices])}
            </>
          )}
          {isFiltered(view) && (
            <PageLink variant="tertiary" href={viewHref(withoutFilters(view))}>
              Clear Filters
            </PageLink>
          )}
        </div>
        {view.eventId && (
          <Note action={<PageLink href={href({ eventId: null })}>Show All Events</PageLink>}>
            Only reports from one event.
          </Note>
        )}
        {view.aboutId && (
          <Note action={<PageLink href={href({ aboutId: null })}>Show Everyone</PageLink>}>
            Only reports about one account, its photos or a cover it set.
          </Note>
        )}
        {view.filedById && (
          <Note action={<PageLink href={href({ filedById: null })}>Show Everyone</PageLink>}>
            Only reports that one account filed.
          </Note>
        )}
        {children}
      </div>
    </>
  );
};
