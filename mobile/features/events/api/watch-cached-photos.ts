import { hashKey, type Query, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { AppState, Platform } from "react-native";
import { z } from "zod";
import { onAccountCleared } from "@/lib/account-cleared";
import { onApiChange } from "@/lib/api/changes";
import { getErrorCode, isConnectionError } from "@/lib/api/errors";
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
import { listsChangedBy } from "../lib/list-changes";
import {
  expirePhotoLists,
  forgetPhotoList,
  isPastSavedPages,
  keepPhotoListsOf,
  savedPhotoList,
  savePhotoList,
} from "../lib/saved-photo-lists";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import { setListedEvent } from "./queries";
import { isRefusal } from "./refusals";

/** By then the page has let go of the photos, and the app has opened. */
const CLEAN_UP_DELAY_MS = 3000;

/** A gallery loads page by page: one write for all of them. */
const WRITE_DELAY_MS = 1000;

/** Per event, when its photos go (null if they don't), the person's role, and the photos this phone may have pictures of. */
const recordSchema = z.record(
  z.string(),
  z.object({ closesAt: z.string().nullable(), role: z.string().optional(), photos: z.array(z.string()) }),
);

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
  /** Events whose photo list is about to be saved. */
  const listsToSave = new Set<string>();
  let listsTimer: ReturnType<typeof setTimeout> | undefined;
  /** How often a list may have become wrong, and at which count that was: for one event, and for all. */
  let changes = 0;
  let allChangedAt = 0;
  const changedAt = new Map<string, number>();
  /** The count when a full list was asked for, and that of the last one answered. */
  const askedAt = new Map<string, number>();
  const readAt = new Map<string, number>();
  /** Changes to the photos that are sent and not over: a list read meanwhile may hold what they take out. */
  let waiting = 0;
  let stopped = false;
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
    clearTimeout(listsTimer);
    listsTimer = undefined;
    if (waiting > 0) return;
    for (const eventId of listsToSave) {
      const list = queryClient.getQueryData<Gallery>(eventsKeys.gallery(eventId));
      if (list) savePhotoList(eventId, { userId, closesAt: record[eventId]?.closesAt ?? null }, list);
    }
    listsToSave.clear();
  };

  /**
   * A saved list may be wrong now, one event's or everyone's: it goes, and so
   * does one about to be saved. The next full list that is asked for from here
   * on is saved again; one that was already on its way isn't.
   */
  const listsMayBeWrong = (eventId?: string) => {
    changes += 1;
    if (eventId) {
      changedAt.set(eventId, changes);
      listsToSave.delete(eventId);
      forgetPhotoList(eventId);
    } else {
      allChangedAt = changes;
      listsToSave.clear();
      removeSavedPhotoLists();
    }
  };

  const saveListsSoon = () => {
    if (listsToSave.size > 0) listsTimer ??= setTimeout(saveLists, WRITE_DELAY_MS);
  };

  const saveListSoon = (eventId: string) => {
    if (Math.max(changedAt.get(eventId) ?? 0, allChangedAt) > (readAt.get(eventId) ?? 0)) return;
    listsToSave.add(eventId);
    saveListsSoon();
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
    listsMayBeWrong(eventId);
    if (!record[eventId]) return;
    gone.add(eventId);
    cleanUpTimer ??= setTimeout(() => void cleanUp(), CLEAN_UP_DELAY_MS);
  };

  const eventAnswered = (event: EventResponseDto) => {
    if (photosGone(event)) return photosOver(event.id);
    gone.delete(event.id);
    openAt.set(event.id, Date.now());
    const known = (record[event.id] ??= { closesAt: null, photos: [] });
    // Organizers are listed photos that others aren't.
    if (known.role && known.role !== event.accessLevel) listsMayBeWrong(event.id);
    if (known.closesAt === event.galleryClosesAt && known.role === event.accessLevel) return;
    if (known.closesAt !== event.galleryClosesAt) {
      // The saved list has the old closing time.
      forgetPhotoList(event.id);
      saveListSoon(event.id);
    }
    known.closesAt = event.galleryClosesAt;
    known.role = event.accessLevel;
    changed();
  };

  /** Home's copy opens the event offline, so it learns the closing time the event's page heard. */
  const showOnHome = (event: EventResponseDto) => {
    const lists = queryClient.getQueriesData<EventResponseDto[]>({ queryKey: eventsKeys.all });
    const listed = lists.flatMap(([, events]) => events ?? []).filter(({ id }) => id === event.id);
    if (listed.some((copy) => copy.galleryClosesAt !== event.galleryClosesAt || photosGone(copy) !== photosGone(event)))
      setListedEvent(queryClient, event.id, event);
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

  /**
   * With a network an event opens with the first page of its saved list. If nothing answers, the
   * rest comes in too. The query stays failed and as old as it was, so the page still says so.
   */
  const showWholeSavedList = (eventId: string, query: Query) => {
    const shown = query.state.data as Gallery | undefined;
    if (!shown?.pages.every(({ signedAt }) => signedAt === 0)) return;
    const whole = savedPhotoList(eventId, userId, { whole: true });
    if (whole && whole.pages.length > shown.pages.length) query.setState({ data: whole });
  };

  const stopWatching = queryClient.getQueryCache().subscribe((change) => {
    if (change.type !== "updated") return;
    const { action, query } = change;
    const id = idOf(query.queryKey);
    const eventId = (query.queryKey[0] as ApiKey)?.path?.eventId;
    if (action.type === "error" && eventId && (id === DETAIL_ID || id === PHOTOS_ID) && isRefusal(action.error))
      photosOver(eventId);
    // The account may see nothing for now. The pictures stay: it may be back soon.
    if (action.type === "error" && getErrorCode(action.error) === "ACCOUNT_SUSPENDED") listsMayBeWrong();
    // Left, removed or deleted, also when the app takes the event off Home itself.
    if (action.type === "success" && id === LIST_ID && query.state.data) {
      const eventIds = new Set((query.state.data as EventResponseDto[]).map((event) => event.id));
      listsToSave.forEach((listed) => !eventIds.has(listed) && listsToSave.delete(listed));
      keepPhotoListsOf(eventIds);
    }
    // The page's own list, without a filter, and all of it, not one more page.
    const isPageList = eventId && query.queryHash === hashKey(eventsKeys.gallery(eventId));
    if (isPageList && action.type === "error" && isConnectionError(action.error)) showWholeSavedList(eventId, query);
    if (isPageList && action.type === "fetch" && !action.meta?.fetchMore) askedAt.set(eventId, changes);
    // What the app itself puts in a list (`manual`) may be older than the last answer.
    if (action.type !== "success" || action.manual || !query.state.data) return;
    if (id === DETAIL_ID) {
      eventAnswered(query.state.data as EventResponseDto);
      showOnHome(query.state.data as EventResponseDto);
    }
    if (id === PHOTOS_ID && eventId) photosAnswered(eventId, query.state.data as Gallery | PhotoResponseDto[]);
    if (isPageList) {
      const isNextPage = Boolean(query.state.fetchMeta?.fetchMore);
      if (!isNextPage) readAt.set(eventId, askedAt.get(eventId) ?? 0);
      // A page further down than what is saved changes nothing.
      if (!isNextPage || !isPastSavedPages(query.state.data as Gallery)) saveListSoon(eventId);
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
    // The app may be closed from here: what waits to be saved is newer than what is.
    else saveLists();
  });
  const stopHearingChanges = onApiChange((request) => {
    const eventOf = (photoId: string) => Object.keys(record).find((id) => record[id]!.photos.includes(photoId));
    const lists = listsChangedBy(request, eventOf);
    if (lists === "none") return () => {};
    const eventId = lists === "all" ? undefined : lists.eventId;
    listsMayBeWrong(eventId);
    waiting += 1;
    return () => {
      // By now the lists here may be another account's.
      if (stopped) return;
      waiting -= 1;
      listsMayBeWrong(eventId);
      saveListsSoon();
    };
  });

  const stop = () => {
    stopped = true;
    gone.clear();
    clearTimeout(writeTimer);
    clearTimeout(listsTimer);
    clearTimeout(cleanUpTimer);
    clearTimeout(opened);
    subscription.remove();
    stopHearingChanges();
    stopWatching();
    stopListening();
  };
  // Every picture goes with the account, and so does the record (`clearImageCaches`).
  const stopListening = onAccountCleared(stop);
  return stop;
};
