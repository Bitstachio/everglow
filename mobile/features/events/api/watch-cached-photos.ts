import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { AppState } from "react-native";
import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorCode } from "@/lib/api/errors";
import {
  CLEAN_UP_DELAY_MS,
  closedEventsGone,
  eventPhotosGone,
  eventsWithCachedPhotos,
  forgetCachedPhotos,
  photosGone,
  photosMissingFrom,
  rememberClosing,
  rememberPhotos,
} from "../lib/cached-photos";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import { NO_ACCESS_CODES } from "./queries";

type ApiKey = { _id?: string; path?: { eventId?: string } } | undefined;

const idOf = (key: QueryKey) => (key[0] as ApiKey)?._id;
const LIST_ID = idOf(eventsKeys.all);
const DETAIL_ID = idOf(eventsKeys.detail(""));
const PHOTOS_ID = idOf(eventsKeys.photos(""));

/** An event ended early keeps its photos until it closes, and one under review keeps them too. */
const keepsPhotos = (event: EventResponseDto) => event.galleryState === "OPEN" && event.status !== "SUSPENDED";

const eventAnswered = (event: EventResponseDto) => {
  if (keepsPhotos(event)) rememberClosing(event.id, event.galleryClosesAt);
  else eventPhotosGone(event.id);
};

const photosAnswered = (
  queryClient: QueryClient,
  eventId: string,
  key: QueryKey,
  list: Gallery | PhotoResponseDto[],
) => {
  const photos = Array.isArray(list) ? list : list.pages.flatMap((page) => page.items);
  const event =
    queryClient.getQueryData<EventResponseDto>(eventsKeys.detail(eventId)) ??
    queryClient
      .getQueriesData<EventResponseDto[]>({ queryKey: eventsKeys.all })
      .flatMap(([, events]) => events ?? [])
      .find(({ id }) => id === eventId);
  rememberPhotos(eventId, event?.galleryClosesAt ?? null, photos);

  // A filtered list leaves out photos that are still there.
  const filters = key[2] as Record<string, unknown> | undefined;
  if (filters && Object.values(filters).some((value) => value !== null)) return;
  const complete = Array.isArray(list) || !list.pages.at(-1)?.nextCursor;
  const loadedBackTo = complete ? null : photos.at(-1)?.createdAt;
  if (loadedBackTo === undefined) return;
  photosGone(photosMissingFrom(eventId, new Set(photos.map(({ id }) => id)), loadedBackTo));
};

/** Learns from the answers the app gets anyway. It never asks for anything itself. */
const watchAnswers = (queryClient: QueryClient) =>
  queryClient.getQueryCache().subscribe((change) => {
    if (change.type !== "updated") return;
    const { action, query } = change;
    const id = idOf(query.queryKey);
    if (id !== LIST_ID && id !== DETAIL_ID && id !== PHOTOS_ID) return;
    const eventId = (query.queryKey[0] as ApiKey)?.path?.eventId;

    if (action.type === "error") {
      if (eventId && NO_ACCESS_CODES.has(getErrorCode(action.error) ?? "")) eventPhotosGone(eventId);
      return;
    }
    if (action.type !== "success" || !query.state.data) return;

    if (id === PHOTOS_ID) {
      if (eventId)
        photosAnswered(queryClient, eventId, query.queryKey, query.state.data as Gallery | PhotoResponseDto[]);
    } else if (id === DETAIL_ID) {
      eventAnswered(query.state.data as EventResponseDto);
    } else if (!action.manual) {
      // Only what the API answered says an event is missing.
      const events = new Map((query.state.data as EventResponseDto[]).map((event) => [event.id, event]));
      for (const known of eventsWithCachedPhotos()) {
        const event = events.get(known);
        if (event) eventAnswered(event);
        else eventPhotosGone(known);
      }
    }
  });

/**
 * Deletes the pictures of photos that are gone from this phone
 * (`lib/cached-photos.ts`): the event closed or was suspended or deleted, the
 * person isn't in it any more, or the photo was deleted or hidden from them.
 * Returns how to stop.
 */
export const watchCachedPhotos = (queryClient: QueryClient) => {
  const stopWatching = watchAnswers(queryClient);
  // The pictures themselves go with the account in the auth context.
  const stopListening = onAccountCleared(forgetCachedPhotos);
  // Offline there is no answer to go by, only the clock: at the start, once the app is open, and on coming back to it.
  const opened = setTimeout(closedEventsGone, CLEAN_UP_DELAY_MS);
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") closedEventsGone();
  });
  return () => {
    stopWatching();
    stopListening();
    clearTimeout(opened);
    subscription.remove();
  };
};
