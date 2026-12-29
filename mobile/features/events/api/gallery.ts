import { hashKey, useInfiniteQuery, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { photosControllerListPhotos } from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { eventsKeys } from "./keys";
import { readRemembering } from "./refusals";
import {
  DEFAULT_GALLERY_FILTERS,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  hasActiveGalleryFilters,
  type GalleryFilters,
} from "../lib/gallery-filters";
import { savedPhotoList } from "../lib/saved-photo-lists";
import type { PhotoResponseDto } from "../types";

/** How many photos the first page holds: a few screens, so it comes quickly. */
const FIRST_PAGE_SIZE = 60;

/** The most the API returns at a time. Later pages load ahead of the scroll and reload together, so fewer is better. */
const NEXT_PAGE_SIZE = 100;

/**
 * How long a photo keeps its link when the list is read again. Links live 15
 * minutes, so one kept to the last moment is still good for ten.
 */
const KEEP_LINK_MS = 5 * 60 * 1000;

/** One page of the contact sheet, with when its links were signed. */
export type GalleryPage = { items: PhotoResponseDto[]; nextCursor: string | null; signedAt: number };

/** A frame and when its links were signed, so a download knows whether to renew them first. */
export type SignedPhoto = { photo: PhotoResponseDto; signedAt: number };

type GalleryQuery = {
  eventId: string;
  filters: GalleryFilters;
  /** The event's: its days bound the filter by day. */
  timeZone: string | undefined;
};

const listQuery = ({ filters, timeZone }: GalleryQuery) => {
  const createdAfter = galleryUploadedAfterIso(filters.uploadedFrom, timeZone);
  const createdBefore = galleryUploadedBeforeIso(filters.uploadedTo, timeZone);
  return {
    ...(filters.addedByIds.length > 0 ? { addedById: filters.addedByIds } : {}),
    ...(createdAfter ? { createdAfter } : {}),
    ...(createdBefore ? { createdBefore } : {}),
  };
};

const readPage = async (gallery: GalleryQuery, cursor?: string, signal?: AbortSignal): Promise<GalleryPage> => {
  const signedAt = Date.now();
  const { data } = await photosControllerListPhotos({
    path: { eventId: gallery.eventId },
    query: {
      limit: cursor ? NEXT_PAGE_SIZE : FIRST_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
      ...listQuery(gallery),
    },
    signal,
    throwOnError: true,
  });
  const page = unwrapEnvelope(data);
  return {
    items: page.items,
    nextCursor: page.nextCursor ?? null,
    signedAt,
  };
};

export type Gallery = InfiniteData<GalleryPage, string | undefined>;

/**
 * Every field matches, except that a link (`url` or any field named `…Url`) only has to
 * be there on both or on neither: a link that has just appeared is taken.
 */
const sameButLinks = (a: PhotoResponseDto, b: PhotoResponseDto) => {
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) =>
    /url$/i.test(key) ? !left[key] === !right[key] : left[key] === right[key],
  );
};

/**
 * The API signs every link anew on each read. A photo already held keeps the
 * object and link it has while that link has long to live, so reading the list
 * again changes only the photos that changed. `signedAt` stays the oldest
 * link's, which is what decides whether a download renews it first.
 */
export const keepHeldPhotos = (page: GalleryPage, gallery: Gallery | undefined, now = Date.now()): GalleryPage => {
  const held = new Map<string, SignedPhoto>();
  for (const { items, signedAt } of gallery?.pages ?? []) {
    if (now - signedAt < KEEP_LINK_MS) for (const photo of items) held.set(photo.id, { photo, signedAt });
  }
  let signedAt = page.signedAt;
  const items = page.items.map((photo) => {
    const known = held.get(photo.id);
    if (!known || !sameButLinks(known.photo, photo)) return photo;
    signedAt = Math.min(signedAt, known.signedAt);
    return known.photo;
  });
  return { ...page, items, signedAt };
};

const samePage = (a: GalleryPage, b: GalleryPage | undefined) =>
  a === b ||
  (a.nextCursor === b?.nextCursor &&
    a.signedAt === b.signedAt &&
    a.items.length === b.items.length &&
    a.items.every((photo, index) => photo === b.items[index]));

/** The list as it was when reading it again changed nothing, so nothing that shows it renders. */
const keepUnchanged = (previous: unknown, next: unknown): unknown => {
  const [before, after] = [previous as Gallery | undefined, next as Gallery];
  if (!before || before.pages.length !== after.pages.length) return after;
  return after.pages.every((page, index) => samePage(page, before.pages[index])) ? before : after;
};

/**
 * While another filter loads, the photos of the last one stay (as placeholder
 * data), so the grid never empties in between. Another event's photos don't.
 */
export const useGalleryQuery = (
  eventId: string,
  enabled: boolean,
  filters: GalleryFilters = DEFAULT_GALLERY_FILTERS,
  timeZone?: string,
  userId?: string,
) =>
  useInfiniteQuery({
    // Without the time zone: an event's is fixed from the moment it can hold photos.
    queryKey: eventsKeys.gallery(eventId, filters),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal, client, queryKey }) =>
      keepHeldPhotos(
        await readRemembering(
          client,
          "photos",
          eventId,
          signal,
          readPage({ eventId, filters, timeZone }, pageParam, signal),
        ),
        client.getQueryData<Gallery>(queryKey),
      ),
    structuralSharing: keepUnchanged,
    // Until the API's first answer, and offline: the list saved on this phone, if the event was opened before.
    initialData: () =>
      enabled && userId && !hasActiveGalleryFilters(filters) ? savedPhotoList(eventId, userId) : undefined,
    initialDataUpdatedAt: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (previous, previousQuery) =>
      previousQuery &&
      hashKey(previousQuery.queryKey.slice(0, -1)) === hashKey(eventsKeys.gallery(eventId).slice(0, -1))
        ? previous
        : undefined,
  });

/** A deliberate bulk action reads the complete, currently visible collection. A refusal takes the photos off the page. */
export const readAllGalleryPhotos = async (
  queryClient: QueryClient,
  eventId: string,
  signal: AbortSignal,
  filters: GalleryFilters = DEFAULT_GALLERY_FILTERS,
  timeZone?: string,
): Promise<SignedPhoto[]> => {
  const photos = new Map<string, SignedPhoto>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await readRemembering(
      queryClient,
      "photos",
      eventId,
      signal,
      readPage({ eventId, filters, timeZone }, cursor, signal),
    );
    for (const photo of page.items) photos.set(photo.id, { photo, signedAt: page.signedAt });
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated photo cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...photos.values()];
};
