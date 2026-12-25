import type { ReactNode } from "react";
import { PageLink } from "@/components/ui/button";
import { LinkMenu } from "@/components/ui/link-menu";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { SearchField } from "@/components/ui/search-field";
import {
  type EventView,
  type GalleryFilter,
  isFiltered,
  type StatusFilter,
  viewHref,
} from "@/features/events/event-view";
import { firstPage } from "@/lib/list-page";

const statusLabels: [StatusFilter | null, string][] = [
  [null, "Any Status"],
  ["active", "Active"],
  ["under-review", "Under Review"],
  ["suspended", "Suspended"],
];

const galleryLabels: [GalleryFilter | null, string][] = [
  [null, "Any Gallery"],
  ["upcoming", "Upcoming"],
  ["open", "Open"],
  ["closed", "Closed"],
];

type EventsFrameProps = {
  view: EventView;
  /** Says when the events were loaded. */
  loadedAt: ReactNode;
  /** The events. */
  children: ReactNode;
};

/** Everything on the page that the address alone decides, so that it is there before the events are. */
export const EventsFrame = ({ view, loadedAt, children }: EventsFrameProps) => (
  <>
    <PageHeader
      title="Events"
      description="Every event, newest first, with who runs it and how full it is."
      actions={loadedAt}
    />
    <div className="flex flex-col gap-4">
      <PageStatus page={view.page} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          // Starts over when the search changes in another way, such as by the back button.
          key={view.search}
          action="/events"
          name="q"
          label="Search events"
          placeholder="Event title or event ID"
          defaultValue={view.search ?? undefined}
          keep={{ ...(view.status && { status: view.status }), ...(view.gallery && { gallery: view.gallery }) }}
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
        <LinkMenu
          label="Gallery"
          value={galleryLabels.find(([gallery]) => gallery === view.gallery)![1]}
          items={galleryLabels.map(([gallery, label]) => ({
            label,
            href: viewHref({ ...view, gallery, page: firstPage }),
            current: gallery === view.gallery,
          }))}
        />
        {isFiltered(view) && (
          <PageLink variant="tertiary" href="/events">
            Clear Filters
          </PageLink>
        )}
      </div>
      {children}
    </div>
  </>
);
