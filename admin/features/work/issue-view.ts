import { z } from "zod";
import { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import type { IssueFilter } from "@/features/work/list-issues";
import { readTrackerPage } from "@/features/work/page";
import { firstPage, type ListPage, writePage } from "@/lib/list-page";

/** "in-review" in the address is IN_REVIEW here. */
const toWord = (value: string) => value.toLowerCase().replaceAll("_", "-");
const wordOf = <T extends string>(values: Record<string, T>) =>
  z
    .string()
    .transform((word) => Object.values(values).find((value) => toWord(value) === word) ?? null)
    .nullable()
    .catch(null);

/** Someone or something chosen from a list, or "none" for the issues that have nobody or nothing there. */
const idOrNone = z
  .union([z.uuid(), z.literal("none")])
  .nullable()
  .catch(null);

/** Anyone can write anything in the address, so whatever isn't known is left out. */
const viewSchema = z.object({
  search: z
    .string()
    // Postgres refuses the character with code 0.
    .transform((text) => text.replaceAll("\0", "").trim().slice(0, 200) || null)
    .nullable()
    .catch(null),
  assignee: idOrNone,
  project: idOrNone,
  label: z.uuid().nullable().catch(null),
  priority: wordOf(IssuePriority),
  /** Only the issues in this one, page by page. */
  status: wordOf(IssueStatus),
});

/** The same issues in two ways, each with its own address. */
export type Layout = "list" | "board";

const paths: Record<Layout, string> = { list: "/issues", board: "/issues/board" };

export const layoutPath = ({ layout }: Pick<IssueView, "layout">) => paths[layout];

/** What the address asks for. */
export type IssueView = z.output<typeof viewSchema> & { page: ListPage; layout: Layout };

type SearchParams = Record<string, string | string[] | undefined>;

export const readIssueView = (params: SearchParams, layout: Layout = "list"): IssueView => {
  const { q, assignee, project, label, priority, status, ...rest } = params;
  const view = viewSchema.parse({ search: q, assignee, project, label, priority, status });
  // The board shows every status at once and the first few of each, so it has neither a status nor pages.
  return layout === "board"
    ? { ...view, layout, status: null, page: firstPage }
    : { ...view, layout, page: readTrackerPage(rest) };
};

/** The filters as they are written in the address. Not the page: another filter starts at the first one again. */
export const viewParams = (view: IssueView): Record<string, string> => {
  const { search, assignee, project, label, priority, status } = view;
  const params = {
    q: search,
    assignee,
    project,
    label,
    priority: priority && toWord(priority),
    status: status && toWord(status),
  };
  return Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== null));
};

export const issuesHref = (view: Partial<IssueView> = {}) => {
  const whole = { ...readIssueView({}), ...view };
  const params = new URLSearchParams(viewParams(whole));
  writePage(params, whole.page);
  return params.size ? `${layoutPath(whole)}?${params}` : layoutPath(whole);
};

/** What to ask the tracker for. The status is left out, because the list asks for each one by itself. */
export const filterOf = ({ search, assignee, project, label, priority }: IssueView): IssueFilter => ({
  search: search ?? undefined,
  assigneeIds: assignee ? [assignee === "none" ? null : assignee] : undefined,
  projectIds: project ? [project === "none" ? null : project] : undefined,
  labelIds: label ? [label] : undefined,
  priorities: priority ? [priority] : undefined,
});

/** Whether the view leaves some issues out, apart from by their status. */
export const isNarrowed = ({ search, assignee, project, label, priority }: IssueView) =>
  [search, assignee, project, label, priority].some((value) => value !== null);

/** The same view without its filters. */
export const unfiltered = { search: null, assignee: null, project: null, label: null, priority: null, page: firstPage };
