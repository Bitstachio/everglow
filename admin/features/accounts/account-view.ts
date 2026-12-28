import { z } from "zod";
import type { AccountFilters } from "@/lib/api/accounts";
import { cursorOf, type ListPage, readPage, writePage } from "@/lib/list-page";
import { canMatch, readSearch } from "@/lib/search-text";

const statuses = { active: "ACTIVE", suspended: "SUSPENDED", deleting: "DELETING" } as const;

export type StatusFilter = keyof typeof statuses;

/** What the address asks for. */
export type AccountView = {
  /** Part of a username, or a whole account ID. */
  search: string | null;
  status: StatusFilter | null;
  page: ListPage;
};

/** The most the API takes. A username is shorter. */
const MAX_SEARCH = 50;

const statusSchema = z.enum(["active", "suspended", "deleting"]).nullable().catch(null);

type SearchParams = Record<string, string | string[] | undefined>;

/** Anyone can write anything in the address, so whatever isn't known is left out. */
export const readView = ({ q, status, ...rest }: SearchParams): AccountView => ({
  search: readSearch(q),
  status: statusSchema.parse(status),
  page: readPage(rest),
});

export const viewHref = ({ search, status, page }: AccountView) => {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (status) params.set("status", status);
  writePage(params, page);
  return params.size ? `/accounts?${params}` : "/accounts";
};

export const isFiltered = ({ search, status }: AccountView) => Boolean(search ?? status);

/** What to ask the API for, or null when no account can match. */
export const viewFilters = ({ search, status, page }: AccountView): AccountFilters | null => {
  if (search && !canMatch(search, MAX_SEARCH)) return null;
  return {
    q: search ?? undefined,
    status: status ? statuses[status] : undefined,
    cursor: cursorOf(page) ?? undefined,
  };
};
