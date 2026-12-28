import { readTrackerPage } from "@/features/work/page";
import { firstPage, type ListPage, writePage } from "@/lib/list-page";

/** What the address of the Agents page asks for. */
export type AgentsView = { /** The revoked and expired ones. */ hasEnded: boolean; page: ListPage };

type SearchParams = Record<string, string | string[] | undefined>;

export const readAgentsView = ({ show, ...rest }: SearchParams): AgentsView => ({
  hasEnded: show === "ended",
  page: readTrackerPage(rest),
});

export const AGENTS_PATH = "/agents";
export const CONNECT_PATH = "/agents/new";

export const agentsHref = ({ hasEnded, page = firstPage }: { hasEnded: boolean; page?: ListPage }) => {
  const params = new URLSearchParams(hasEnded ? { show: "ended" } : {});
  writePage(params, page);
  return params.size ? `${AGENTS_PATH}?${params}` : AGENTS_PATH;
};
