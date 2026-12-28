import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { AppState } from "react-native";
import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorCode } from "@/lib/api/errors";
import {
  CLEAN_UP_DELAY_MS,
  closedEventsGone,
  eventGone,
  eventOpen,
  eventsMissingFrom,
  forgetCachedPhotos,
  nextStep,
  photosGone,
  photosListed,
  photosMissingFrom,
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

/** Its photo list goes too: a page that opened with it would download the pictures again. */
const photosOver = (queryClient: QueryClient, eventId: string) => {
  eventGone(eventId);
  queryClient.removeQueries({ queryKey: eventsKeys.photos(eventId), type: "inactive" });
};

const eventAnswered = (queryClient: QueryClient, event: EventResponseDto, readFrom: number) => {
  if (keepsPhotos(event)) eventOpen(event.id, event.galleryClosesAt, readFrom);
  else photosOver(queryClient, event.id);
};

/**
 * The event's page may still know it as open, from before, so it takes this
 * over. The list can also be the older answer of the two, so the page asks
 * again: at once if it is on screen, otherwise when it opens.
 */
const showOnItsPage = (queryClient: QueryClient, event: EventResponseDto) => {
  if (keepsPhotos(event)) return;
  const queryKey = eventsKeys.detail(event.id);
  queryClient.setQueryData<EventResponseDto>(queryKey, (known) => known && event);
  void queryClient.invalidateQueries({ queryKey });
};

const closesAtOf = (queryClient: QueryClient, eventId: string) =>
  (
    queryClient.getQueryData<EventResponseDto>(eventsKeys.detail(eventId)) ??
    queryClient
      .getQueriesData<EventResponseDto[]>({ queryKey: eventsKeys.all })
      .flatMap(([, events]) => events ?? [])
      .find(({ id }) => id === eventId)
  )?.galleryClosesAt ?? null;

const photosAnswered = (queryClient: QueryClient, eventId: string, query: Query, readFrom: number) => {
  const list = query.state.data as Gallery | PhotoResponseDto[];
  const closesAt = closesAtOf(queryClient, eventId);
  // The next page: the ones before it were read earlier, and say nothing new.
  if (!Array.isArray(list) && query.state.fetchMeta?.fetchMore) {
    photosListed(eventId, closesAt, list.pages.at(-1)?.items ?? [], readFrom);
    return;
  }
  const photos = Array.isArray(list) ? list : list.pages.flatMap((page) => page.items);
  photosListed(eventId, closesAt, photos, readFrom);

  // A filtered list leaves out photos that are still there.
  const filters = query.queryKey[2] as Record<string, unknown> | undefined;
  if (filters && Object.values(filters).some((value) => value !== null)) return;
  const complete = Array.isArray(list) || !list.pages.at(-1)?.nextCursor;
  const loadedBackTo = complete ? null : photos.at(-1)?.createdAt;
  if (loadedBackTo === undefined) return;
  photosGone(photosMissingFrom(eventId, new Set(photos.map(({ id }) => id)), loadedBackTo, readFrom));
};

/**
 * Learns from the answers the app gets anyway, and only from those: what the
 * app itself puts in a list (`manual`) may be older. It asks for nothing
 * itself, except that an open page whose event the list calls gone asks once more.
 */
const watchAnswers = (queryClient: QueryClient) => {
  const readsFrom = new WeakMap<Query, number>();
  return queryClient.getQueryCache().subscribe((change) => {
    if (change.type !== "updated") return;
    const { action, query } = change;
    const id = idOf(query.queryKey);
    if (id !== LIST_ID && id !== DETAIL_ID && id !== PHOTOS_ID) return;
    const eventId = (query.queryKey[0] as ApiKey)?.path?.eventId;

    if (action.type === "fetch") readsFrom.set(query, nextStep());
    if (action.type === "error" && eventId && NO_ACCESS_CODES.has(getErrorCode(action.error) ?? ""))
      photosOver(queryClient, eventId);
    if (action.type !== "success" || action.manual || !query.state.data) return;
    const readFrom = readsFrom.get(query) ?? 0;

    if (id === PHOTOS_ID) {
      if (eventId) photosAnswered(queryClient, eventId, query, readFrom);
    } else if (id === DETAIL_ID) {
      eventAnswered(queryClient, query.state.data as EventResponseDto, readFrom);
    } else {
      const events = query.state.data as EventResponseDto[];
      events.forEach((event) => {
        eventAnswered(queryClient, event, readFrom);
        showOnItsPage(queryClient, event);
      });
      eventsMissingFrom(new Set(events.map((event) => event.id)), readFrom).forEach((missing) =>
        photosOver(queryClient, missing),
      );
    }
  });
};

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
