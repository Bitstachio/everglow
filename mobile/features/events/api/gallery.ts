import { useInfiniteQuery } from "@tanstack/react-query";
import { photosControllerListPhotos } from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { eventsKeys } from "./keys";
import type { PhotoResponseDto } from "../types";

/** How many frames the contact sheet asks for at a time. */
const GALLERY_PAGE_SIZE = 60;

/** One page of the contact sheet, with when its links were signed. */
export type GalleryPage = { items: PhotoResponseDto[]; nextCursor: string | null; signedAt: number };

/** A frame and when its links were signed, so a download knows whether to renew them first. */
export type SignedPhoto = { photo: PhotoResponseDto; signedAt: number };

type GalleryQuery = {
  eventId: string;
  /**
   * Uploaders to include. Empty / omit = everyone. One id uses the API
   * `addedById` param; several are filtered on the client until the API
   * accepts multiple.
   */
  addedByIds?: string[];
};

const scopeItems = (items: PhotoResponseDto[], addedByIds: string[] | undefined) => {
  if (!addedByIds || addedByIds.length === 0) return items;
  if (addedByIds.length === 1) return items;
  const allowed = new Set(addedByIds);
  return items.filter((photo) => photo.addedById !== null && allowed.has(photo.addedById));
};

const readPage = async (
  { eventId, addedByIds }: GalleryQuery,
  cursor?: string,
  signal?: AbortSignal,
): Promise<GalleryPage> => {
  const signedAt = Date.now();
  const serverAddedById = addedByIds?.length === 1 ? addedByIds[0] : undefined;
  const { data } = await photosControllerListPhotos({
    path: { eventId },
    query: {
      limit: GALLERY_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
      ...(serverAddedById ? { addedById: serverAddedById } : {}),
    },
    signal,
    throwOnError: true,
  });
  const page = unwrapEnvelope(data);
  return {
    items: scopeItems(page.items, addedByIds),
    nextCursor: page.nextCursor ?? null,
    signedAt,
  };
};

export const useGalleryQuery = (eventId: string, enabled: boolean, addedByIds?: string[]) =>
  useInfiniteQuery({
    queryKey: eventsKeys.gallery(eventId, addedByIds),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => readPage({ eventId, addedByIds }, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** A deliberate bulk action reads the complete, currently visible collection. */
export const readAllGalleryPhotos = async (
  eventId: string,
  signal: AbortSignal,
  addedByIds?: string[],
): Promise<SignedPhoto[]> => {
  const photos = new Map<string, SignedPhoto>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await readPage({ eventId, addedByIds }, cursor, signal);
    for (const photo of page.items) photos.set(photo.id, { photo, signedAt: page.signedAt });
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated photo cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...photos.values()];
};
