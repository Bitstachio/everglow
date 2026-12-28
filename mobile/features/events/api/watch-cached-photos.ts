import { hashKey, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { AppState, Platform } from "react-native";
import { z } from "zod";
import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorCode } from "@/lib/api/errors";
import { cachedPhotosFile, removeSavedPhotoLists } from "@/lib/cached-photos-file";
import {
  blurredCacheKey,
  displayCacheKey,
  originalCacheKey,
  REPORT_BLUR,
  thumbnailCacheKey,
} from "../lib/photo-preview";
import { photosGone } from "../lib/event-page";
import { clockSays } from "../lib/events";
import { without } from "../lib/photo-deletes";
import {
  expirePhotoLists,
  forgetPhotoList,
  isPastSavedPages,
  keepPhotoListsOf,
  savePhotoList,
} from "../lib/saved-photo-lists";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import type { DeletingPhotos } from "./photo-deletes";
import { isRefusal } from "./refusals";

/** By then the page has let go of the photos, and the app has opened. */
const CLEAN_UP_DELAY_MS = 3000;

/** A gallery loads page by page: one write for all of them. */
const WRITE_DELAY_MS = 1000;

/** Per event, when its photos go (null if they don't) and the photos this phone may have pictures of. */
const recordSchema = z.record(z.string(), z.object({ closesAt: z.string().nullable(), photos: z.array(z.string()) }));

const readRecord = (): z.infer<typeof recordSchema> => {
  try {
    return recordSchema.parse(JSON.parse(cachedPhotosFile().textSync()));
  } catch {
    // None yet, or unreadable: it fills from the photos shown next.
    return {};
  }
};

/** Every key a photo's pictures are cached under. */
const keysOf = (photoId: string) =>
  [thumbnailCacheKey(photoId), displayCacheKey(photoId), originalCacheKey(photoId)].flatMap((key) => [
    key,
    // Android keeps no blurred copies.
    ...(Platform.OS === "ios" ? Object.values(REPORT_BLUR).map((radius) => blurredCacheKey(key, radius)) : []),
  ]);

type ApiKey = { _id?: string; path?: { eventId?: string } } | undefined;

const idOf = (key: QueryKey) => (key[0] as ApiKey)?._id;
const LIST_ID = idOf(eventsKeys.all);
const DETAIL_ID = idOf(eventsKeys.detail(""));
const PHOTOS_ID = idOf(eventsKeys.photos(""));

/**
 * Deletes an event's pictures from this phone once its photos are gone: it
 * closed or was suspended or deleted, or the person isn't in it any more.
 * `expo-image` can't say which event a picture belongs to, so this keeps a
 * record of it, beside the pictures. It learns from the answers the app gets
 * anyway, and the last one wins. The list of photos an event opens with offline
 * (`lib/saved-photo-lists.ts`) is saved from the same answers and goes with the
 * pictures. Returns how to stop.
 */
export const watchCachedPhotos = (queryClient: QueryClient, userId: string) => {
  const record = readRecord();
  /** Events whose pictures are about to go. */
  const gone = new Set<string>();
  /** When the API last called an event open: this phone's clock may be ahead (`clockSays`). */
  const openAt = new Map<string, number>();
  /** Events whose photo list has changed since it was saved. */
  const listsToSave = new Set<string>();
  let listsTimer: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let cleanUpTimer: ReturnType<typeof setTimeout> | undefined;

  const write = () => {
    writeTimer = undefined;
    try {
      cachedPhotosFile().write(JSON.stringify(record));
    } catch {
      // A full disk: the next change writes it all again.
    }
  };
  const changed = () => {
    writeTimer ??= setTimeout(write, WRITE_DELAY_MS);
  };

  const saveLists = () => {
    listsTimer = undefined;
    for (const eventId of listsToSave) {
      const list = queryClient.getQueryData<Gallery>(eventsKeys.gallery(eventId));
      const deleting = queryClient.getQueryData<DeletingPhotos>(eventsKeys.deletingPhotos(eventId))?.photos ?? [];
      if (!list) continue;
      const pages = list.pages.map((page) => ({ ...page, items: without(page.items, deleting) }));
      savePhotoList(eventId, userId, { ...list, pages });
    }
    listsToSave.clear();
  };

  /** Whether there was a picture to delete. */
  const deletePicture = async (eventId: string, key: string) => {
    try {
      const path = await Image.getCachePathAsync(key);
      // The event may have turned out to be open meanwhile.
      if (!path || !gone.has(eventId)) return false;
      new File(path.startsWith("file://") ? path : `file://${path}`).delete();
      return true;
    } catch {
      // It stays until the image cache drops it.
      return false;
    }
  };

  const cleanUp = async () => {
    cleanUpTimer = undefined;
    let found = false;
    for (const eventId of [...gone]) {
      for (const key of record[eventId]?.photos.flatMap(keysOf) ?? [])
        found = (await deletePicture(eventId, key)) || found;
      if (!gone.delete(eventId)) continue;
      delete record[eventId];
      changed();
    }
    // The phone can't drop one picture from memory. The others are read from disk again.
    if (found) await Image.clearMemoryCache().catch(() => false);
  };

  const photosOver = (eventId: string) => {
    // A page that opened with this list would download the pictures again.
    queryClient.removeQueries({ queryKey: eventsKeys.photos(eventId), type: "inactive" });
    listsToSave.delete(eventId);
    forgetPhotoList(eventId);
    if (!record[eventId]) return;
    gone.add(eventId);
    cleanUpTimer ??= setTimeout(() => void cleanUp(), CLEAN_UP_DELAY_MS);
  };

  const eventAnswered = (event: EventResponseDto) => {
    if (photosGone(event)) return photosOver(event.id);
    gone.delete(event.id);
    openAt.set(event.id, Date.now());
    const known = (record[event.id] ??= { closesAt: null, photos: [] });
    if (known.closesAt === event.galleryClosesAt) return;
    known.closesAt = event.galleryClosesAt;
    changed();
  };

  /**
   * The event's page may still know it as open, so it takes this over from the
   * list. The list can also be the older answer of the two, so the page asks
   * once more: at once if it is on screen, otherwise when it opens.
   */
  const showOnItsPage = (event: EventResponseDto) => {
    const queryKey = eventsKeys.detail(event.id);
    const known = queryClient.getQueryData<EventResponseDto>(queryKey);
    if (!known || photosGone(known) || !photosGone(event)) return;
    queryClient.setQueryData(queryKey, event);
    void queryClient.invalidateQueries({ queryKey });
  };

  const photosAnswered = (eventId: string, list: Gallery | PhotoResponseDto[]) => {
    const known = (record[eventId] ??= { closesAt: null, photos: [] });
    const listed = Array.isArray(list) ? list : list.pages.flatMap(({ items }) => items);
    const photos = new Set([...known.photos, ...listed.map(({ id }) => id)]);
    if (photos.size === known.photos.length) return;
    known.photos = [...photos];
    changed();
  };

  const stopWatching = queryClient.getQueryCache().subscribe((change) => {
    if (change.type !== "updated") return;
    const { action, query } = change;
    const id = idOf(query.queryKey);
    const eventId = (query.queryKey[0] as ApiKey)?.path?.eventId;
    if (action.type === "error" && eventId && (id === DETAIL_ID || id === PHOTOS_ID) && isRefusal(action.error))
      photosOver(eventId);
    // The account may see nothing for now. The pictures stay: it may be back soon.
    if (action.type === "error" && getErrorCode(action.error) === "ACCOUNT_SUSPENDED") {
      listsToSave.clear();
      removeSavedPhotoLists();
    }
    // Left, removed or deleted, also when the app takes the event off Home itself.
    if (action.type === "success" && id === LIST_ID && query.state.data) {
      const eventIds = new Set((query.state.data as EventResponseDto[]).map((event) => event.id));
      listsToSave.forEach((listed) => !eventIds.has(listed) && listsToSave.delete(listed));
      keepPhotoListsOf(eventIds);
    }
    // What the app itself puts in a list (`manual`) may be older than the last answer.
    if (action.type !== "success" || action.manual || !query.state.data) return;
    if (id === DETAIL_ID) eventAnswered(query.state.data as EventResponseDto);
    if (id === PHOTOS_ID && eventId) photosAnswered(eventId, query.state.data as Gallery | PhotoResponseDto[]);
    // The page's own list, without a filter. A page further down than what is saved changes nothing.
    if (eventId && query.queryHash === hashKey(eventsKeys.gallery(eventId))) {
      if (query.state.fetchMeta?.fetchMore && isPastSavedPages(query.state.data as Gallery)) return;
      listsToSave.add(eventId);
      listsTimer ??= setTimeout(saveLists, WRITE_DELAY_MS);
    }
    if (id === LIST_ID)
      (query.state.data as EventResponseDto[]).forEach((event) => {
        eventAnswered(event);
        showOnItsPage(event);
      });
  });

  // Offline there is no answer to go by, only the clock, as on the event's page: once the app has opened, and on coming back to it.
  const lookAtClock = () => {
    for (const [eventId, { closesAt }] of Object.entries(record))
      if (clockSays({ galleryState: "OPEN", galleryClosesAt: closesAt }, openAt.get(eventId) ?? 0) === "closed")
        photosOver(eventId);
    expirePhotoLists();
  };
  const opened = setTimeout(lookAtClock, CLEAN_UP_DELAY_MS);
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") lookAtClock();
  });

  const stop = () => {
    gone.clear();
    clearTimeout(writeTimer);
    clearTimeout(listsTimer);
    clearTimeout(cleanUpTimer);
    clearTimeout(opened);
    subscription.remove();
    stopWatching();
    stopListening();
  };
  // Every picture goes with the account, and so does the record (`clearImageCaches`).
  const stopListening = onAccountCleared(stop);
  return stop;
};
