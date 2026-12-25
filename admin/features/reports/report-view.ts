import { z } from "zod";
import { reasonLabels } from "@/features/reports/describe-report";
import type { ReportFilters, ReportListItem } from "@/lib/api/reports";
import { cursorOf, firstPage, type ListPage, readPage, writePage } from "@/lib/list-page";
import { canMatch, readSearch } from "@/lib/search-text";

type Reason = ReportListItem["reason"];

const outcomes = { upheld: "ACTIONED", dismissed: "DISMISSED", "no-verdict": "TARGET_GONE" } as const;
const queues = { platform: "PLATFORM", organizers: "ORGANIZERS" } as const;

export type Tab = "platform" | "organizers" | "closed";
export type Outcome = keyof typeof outcomes;

/** What the address asks for. */
export type ReportView = {
  tab: Tab;
  /** Part of an event's title. */
  search: string | null;
  reason: Reason | null;
  /** The Closed tab only, like the queue it was closed in. */
  outcome: Outcome | null;
  closedIn: keyof typeof queues | null;
  /** Only this event's reports. */
  eventId: string | null;
  /** Only reports about this account, its photos and the covers it set. */
  aboutId: string | null;
  /** Only reports this account filed. */
  filedById: string | null;
  /** The Platform tab only. Otherwise the least time left comes first. */
  isOldestFirst: boolean;
  page: ListPage;
};

/** The most the API takes. */
const MAX_SEARCH = 255;

/** "child-safety" in the address. */
const slugOf = (reason: Reason) => reason.toLowerCase().replaceAll("_", "-");

const reasonOf = (slug: unknown) =>
  (Object.keys(reasonLabels) as Reason[]).find((reason) => slugOf(reason) === slug) ?? null;

/** Anyone can write anything in the address, so whatever isn't known is left out. */
const viewSchema = z.object({
  tab: z.enum(["platform", "organizers", "closed"]).catch("platform"),
  outcome: z.enum(["upheld", "dismissed", "no-verdict"]).nullable().catch(null),
  closedIn: z.enum(["platform", "organizers"]).nullable().catch(null),
  eventId: z.uuid().nullable().catch(null),
  aboutId: z.uuid().nullable().catch(null),
  filedById: z.uuid().nullable().catch(null),
});

type SearchParams = Record<string, string | string[] | undefined>;

export const readView = ({
  tab,
  q,
  reason,
  outcome,
  queue,
  event,
  about,
  by,
  sort,
  ...rest
}: SearchParams): ReportView => {
  const known = viewSchema.parse({ tab, outcome, closedIn: queue, eventId: event, aboutId: about, filedById: by });
  const isClosed = known.tab === "closed";
  return {
    ...known,
    outcome: isClosed ? known.outcome : null,
    closedIn: isClosed ? known.closedIn : null,
    search: readSearch(q),
    reason: reasonOf(reason),
    isOldestFirst: known.tab === "platform" && sort === "oldest",
    page: readPage(rest),
  };
};

/** Everything in the address of a view. Whatever belongs to another tab is left out. */
const paramsOf = (view: ReportView) => {
  const { tab, search, reason, outcome, closedIn, eventId, aboutId, filedById, isOldestFirst, page } = view;
  const params = new URLSearchParams();
  if (tab !== "platform") params.set("tab", tab);
  if (search) params.set("q", search);
  if (reason) params.set("reason", slugOf(reason));
  if (tab === "closed" && outcome) params.set("outcome", outcome);
  if (tab === "closed" && closedIn) params.set("queue", closedIn);
  if (eventId) params.set("event", eventId);
  if (aboutId) params.set("about", aboutId);
  if (filedById) params.set("by", filedById);
  if (tab === "platform" && isOldestFirst) params.set("sort", "oldest");
  writePage(params, page);
  return params;
};

/** The address of a view. Changing any filter starts at the first page again, since a cursor belongs to one list. */
export const viewHref = (view: ReportView) => {
  const params = paramsOf(view);
  return params.size ? `/reports?${params}` : "/reports";
};

/** What a new search leaves as it is. */
export const keptBySearch = (view: ReportView): Record<string, string> =>
  Object.fromEntries(paramsOf({ ...view, search: null, page: firstPage }));

/** The same tab in the same order, with everything in it. */
export const withoutFilters = ({ tab, isOldestFirst }: ReportView): ReportView => ({
  ...readView({ tab }),
  isOldestFirst,
});

export const isFiltered = ({ search, reason, outcome, closedIn, eventId, aboutId, filedById }: ReportView) =>
  Boolean(search ?? reason ?? outcome ?? closedIn ?? eventId ?? aboutId ?? filedById);

/** What to ask the API for, or null when no report can match. */
export const viewFilters = (view: ReportView): ReportFilters | null => {
  const { tab, search, reason, outcome, closedIn, eventId, aboutId, filedById, isOldestFirst, page } = view;
  if (search && !canMatch(search, MAX_SEARCH)) return null;

  const isClosed = tab === "closed";
  const queue = isClosed ? closedIn : tab;
  return {
    queue: queue ? [queues[queue]] : Object.values(queues),
    status: isClosed ? (outcome ? [outcomes[outcome]] : Object.values(outcomes)) : ["OPEN"],
    sort: isClosed ? "RECENTLY_CLOSED" : isOldestFirst ? "OLDEST" : "TIME_LEFT",
    search: search ?? undefined,
    reason: reason ? [reason] : undefined,
    eventId: eventId ?? undefined,
    subjectUserId: aboutId ?? undefined,
    reporterId: filedById ?? undefined,
    cursor: cursorOf(page) ?? undefined,
  };
};
