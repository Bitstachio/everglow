import { hashKey, useInfiniteQuery } from "@tanstack/react-query";
import { photosControllerListPhotos } from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { eventsKeys } from "./keys";
import {
  DEFAULT_GALLERY_FILTERS,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  type GalleryFilters,
} from "../lib/gallery-filters";
import type { PhotoResponseDto } from "../types";

/** How many frames the contact sheet asks for at a time. */
const GALLERY_PAGE_SIZE = 60;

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
      limit: GALLERY_PAGE_SIZE,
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

/**
 * While another filter loads, the photos of the last one stay (as placeholder
 * data), so the grid never empties in between. Another event's photos don't.
 */
export const useGalleryQuery = (
  eventId: string,
  enabled: boolean,
  filters: GalleryFilters = DEFAULT_GALLERY_FILTERS,
  timeZone?: string,
) =>
  useInfiniteQuery({
    // Without the time zone: an event's is fixed from the moment it can hold photos.
    queryKey: eventsKeys.gallery(eventId, filters),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => readPage({ eventId, filters, timeZone }, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (previous, previousQuery) =>
      previousQuery &&
      hashKey(previousQuery.queryKey.slice(0, -1)) === hashKey(eventsKeys.gallery(eventId).slice(0, -1))
        ? previous
        : undefined,
  });

/** A deliberate bulk action reads the complete, currently visible collection. */
export const readAllGalleryPhotos = async (
  eventId: string,
  signal: AbortSignal,
  filters: GalleryFilters = DEFAULT_GALLERY_FILTERS,
  timeZone?: string,
): Promise<SignedPhoto[]> => {
  const photos = new Map<string, SignedPhoto>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await readPage({ eventId, filters, timeZone }, cursor, signal);
    for (const photo of page.items) photos.set(photo.id, { photo, signedAt: page.signedAt });
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated photo cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...photos.values()];
};
