import { z } from "zod";
import type { EventFilters } from "@/lib/api/events";
import { cursorOf, type ListPage, readPage, writePage } from "@/lib/list-page";
import { canMatch, readSearch } from "@/lib/search-text";

const statuses = { active: "ACTIVE", "under-review": "UNDER_REVIEW", suspended: "SUSPENDED" } as const;
const galleries = { upcoming: "UPCOMING", open: "OPEN", closed: "CLOSED" } as const;

export type StatusFilter = keyof typeof statuses;
export type GalleryFilter = keyof typeof galleries;

/** What the address asks for. */
export type EventView = {
  /** Part of a title, or a whole event ID. */
  search: string | null;
  /** What moderators did to it. */
  status: StatusFilter | null;
  /** Whether it takes photos. */
  gallery: GalleryFilter | null;
  page: ListPage;
};

/** The most the API takes, and the longest a title can be. */
const MAX_SEARCH = 100;

const statusSchema = z.enum(["active", "under-review", "suspended"]).nullable().catch(null);
const gallerySchema = z.enum(["upcoming", "open", "closed"]).nullable().catch(null);

type SearchParams = Record<string, string | string[] | undefined>;

/** Anyone can write anything in the address, so whatever isn't known is left out. */
export const readView = ({ q, status, gallery, ...rest }: SearchParams): EventView => ({
  search: readSearch(q),
  status: statusSchema.parse(status),
  gallery: gallerySchema.parse(gallery),
  page: readPage(rest),
});

export const viewHref = ({ search, status, gallery, page }: EventView) => {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (status) params.set("status", status);
  if (gallery) params.set("gallery", gallery);
  writePage(params, page);
  return params.size ? `/events?${params}` : "/events";
};

export const isFiltered = ({ search, status, gallery }: EventView) => Boolean(search ?? status ?? gallery);

/** What to ask the API for, or null when no event can match. */
export const viewFilters = ({ search, status, gallery, page }: EventView): EventFilters | null => {
  if (search && !canMatch(search, MAX_SEARCH)) return null;
  return {
    q: search ?? undefined,
    status: status ? statuses[status] : undefined,
    galleryState: gallery ? galleries[gallery] : undefined,
    cursor: cursorOf(page) ?? undefined,
  };
};
