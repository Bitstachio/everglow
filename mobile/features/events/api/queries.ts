import { useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  eventsControllerFindAll,
  eventsControllerFindOne,
  eventsControllerGetParticipants,
  eventsControllerListBans,
  eventsControllerPreviewInvite,
  photosControllerFindOne,
  photosControllerListPhotos,
  publicInvitesControllerFindOne,
} from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { isApiError, isTimeoutError } from "@/lib/api/errors";
import { asClosed, clockSays } from "../lib/events";
import { ASK_AGAIN_MS, useClockSays } from "./clock-says";
import type { GalleryPage } from "./gallery";
import { withoutResettingInvites } from "./invite-resets";
import { eventsKeys } from "./keys";
import { forgetRefusal, isRefusal, readRemembering } from "./refusals";
import type {
  EventBanResponseDto,
  EventParticipantResponseDto,
  EventResponseDto,
  InvitePreviewResponseDto,
  PhotoResponseDto,
  PublicInviteResponseDto,
} from "../types";

export const useEventsQuery = (userId: string | undefined) =>
  useQuery({
    queryKey: eventsKeys.list(userId),
    enabled: Boolean(userId),
    // Home opens from this when the app starts offline.
    meta: { persist: true },
    queryFn: async ({ signal, client }): Promise<EventResponseDto[]> => {
      const { data } = await eventsControllerFindAll({ signal, throwOnError: true });
      // The generated options type the envelope as one event; runtime returns an array.
      // Keep that existing schema workaround here until the OpenAPI schema is corrected.
      return withoutResettingInvites(client, unwrapEnvelope(data) as unknown as EventResponseDto[]);
    },
  });

/**
 * Changes one event in Home's list, which stands in for the event while the
 * API can't be reached, also after a restart. `null` takes it off the list.
 */
export const setListedEvent = (queryClient: QueryClient, eventId: string, event: EventResponseDto | null) => {
  for (const [queryKey] of queryClient.getQueriesData<EventResponseDto[]>({ queryKey: eventsKeys.all }))
    queryClient.setQueryData<EventResponseDto[]>(
      queryKey,
      (events) => events?.flatMap((listed) => (listed.id === eventId ? (event ?? []) : listed)),
      // The other events are as old as they were.
      { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
    );
};

const readEvent = async (eventId: string, signal: AbortSignal): Promise<EventResponseDto> => {
  const { data } = await eventsControllerFindOne({ path: { eventId }, signal, throwOnError: true });
  return unwrapEnvelope(data);
};

/**
 * The event as this phone may show it: closed once its closing time has passed,
 * until the API answers (`clockSays`). It asks at once then, and every minute
 * for as long as the answer isn't that it has closed.
 */
export const useEventQuery = (eventId: string | undefined, enabled = true) => {
  const { data, dataUpdatedAt, error, isError, isLoading, isPending, isSuccess, isFetching, fetchStatus, refetch } =
    useQuery({
      queryKey: eventsKeys.detail(eventId ?? ""),
      enabled: Boolean(eventId) && enabled,
      queryFn: async ({ signal, client }) => {
        try {
          return await readRemembering(client, "event", eventId!, signal, readEvent(eventId!, signal));
        } catch (error) {
          // Home's copy must not stand in for it, also after a restart.
          if (isRefusal(error) && !signal.aborted) setListedEvent(client, eventId!, null);
          throw error;
        }
      },
      refetchInterval: ({ state }) =>
        state.data && clockSays(state.data, state.dataUpdatedAt) !== "agrees" ? ASK_AGAIN_MS : false,
    });
  const closed = useClockSays(data, dataUpdatedAt) === "closed";
  useEffect(() => {
    if (enabled && closed) void refetch({ cancelRefetch: false });
  }, [enabled, closed, refetch]);
  const event = useMemo(() => (data && closed ? asClosed(data) : data), [data, closed]);
  return { data: event, error, isError, isLoading, isPending, isSuccess, isFetching, fetchStatus, refetch };
};

/**
 * Asked when a request about an event failed after its page was left: whether
 * they can't open the event any more. Either the API said so, or they left or
 * deleted it and Home's list doesn't have it. A list from before the event's own
 * answer doesn't count: it may miss a new event. Leaving forgets that answer.
 */
export const useCantOpenEvent = () => {
  const queryClient = useQueryClient();
  return (eventId: string, error: unknown) => {
    if (isRefusal(error)) return true;
    const answeredAt = queryClient.getQueryState(eventsKeys.detail(eventId))?.dataUpdatedAt ?? 0;
    const lists = queryClient
      .getQueryCache()
      .findAll({ queryKey: eventsKeys.all })
      .filter(({ state }) => state.data && state.dataUpdatedAt >= answeredAt)
      .map(({ state }) => state.data as EventResponseDto[]);
    return lists.length > 0 && !lists.some((events) => events.some(({ id }) => id === eventId));
  };
};

/**
 * The event as Home last listed it, read once as the page opens. The list
 * answers with the event's own details, so the page draws from it at once
 * while its own request is on the way. Null for an event Home doesn't have.
 */
export const useListedEvent = (eventId: string | undefined): EventResponseDto | null => {
  const queryClient = useQueryClient();
  const [listed] = useState(() =>
    queryClient
      .getQueryCache()
      .findAll({ queryKey: eventsKeys.all })
      .flatMap(({ state }) =>
        ((state.data as EventResponseDto[] | undefined) ?? []).map((event) => ({
          event,
          answeredAt: state.dataUpdatedAt,
        })),
      )
      .find(({ event }) => event.id === eventId),
  );
  const closed = useClockSays(listed?.event, listed?.answeredAt ?? 0) === "closed";
  return useMemo(() => (listed ? (closed ? asClosed(listed.event) : listed.event) : null), [listed, closed]);
};

/** The most the API returns in one page. */
const PHOTO_PAGE_SIZE = 100;

/**
 * Every photo on the roll, newest first. All pages load, since the contact
 * sheet numbers each frame by its place on the whole roll and Save all saves
 * them all.
 */
export const useEventPhotosQuery = (eventId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: eventsKeys.photos(eventId ?? ""),
    enabled: Boolean(eventId) && enabled,
    queryFn: async ({ signal, client }): Promise<PhotoResponseDto[]> => {
      const photos: PhotoResponseDto[] = [];
      let cursor: string | undefined;
      do {
        const { data } = await photosControllerListPhotos({
          path: { eventId: eventId! },
          query: { limit: PHOTO_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
          signal,
          throwOnError: true,
        });
        const page = unwrapEnvelope(data);
        photos.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      if (!signal.aborted) forgetRefusal(client, "photos", eventId!);
      return photos;
    },
  });

/** One photo with newly signed links, without refetching every page of the roll. */
export const fetchEventPhoto = async (photoId: string, signal?: AbortSignal): Promise<PhotoResponseDto> => {
  const { data } = await photosControllerFindOne({ path: { photoId }, signal, throwOnError: true });
  return unwrapEnvelope(data);
};

/**
 * Renews one photo's links and puts it in the roll's contact sheet in its
 * place, so opening that frame again uses them too. Each page keeps the time it
 * was fetched: every other link on it is as old as it was.
 */
export const useRenewEventPhoto = (eventId: string | undefined) => {
  const queryClient = useQueryClient();

  return async (photoId: string, signal?: AbortSignal): Promise<PhotoResponseDto> => {
    const photo = await fetchEventPhoto(photoId, signal);
    if (eventId && !signal?.aborted) {
      const queryKey = eventsKeys.gallery(eventId);
      queryClient.setQueryData<InfiniteData<GalleryPage, string | undefined>>(
        queryKey,
        (gallery) =>
          gallery && {
            ...gallery,
            pages: gallery.pages.map((page) => ({
              ...page,
              items: page.items.map((item) => (item.id === photoId ? photo : item)),
            })),
          },
        { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
      );
    }
    return photo;
  };
};

export const useEventParticipantsQuery = (eventId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: eventsKeys.participants(eventId ?? ""),
    enabled: Boolean(eventId) && enabled,
    queryFn: async ({ signal }): Promise<EventParticipantResponseDto[]> => {
      const { data } = await eventsControllerGetParticipants({
        path: { eventId: eventId! },
        signal,
        throwOnError: true,
      });
      // OpenAPI currently types `data` as a single participant; runtime returns an array.
      return unwrapEnvelope(data) as unknown as EventParticipantResponseDto[];
    },
  });

export const fetchRemovedPeople = async (eventId: string, signal?: AbortSignal): Promise<EventBanResponseDto[]> => {
  const { data } = await eventsControllerListBans({ path: { eventId }, signal, throwOnError: true });
  return unwrapEnvelope(data).items;
};

/** The people removed from an event, newest first. The API lists them for organizers only, so ask for no one else. */
export const useRemovedPeopleQuery = (eventId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: eventsKeys.removed(eventId ?? ""),
    enabled: Boolean(eventId) && enabled,
    queryFn: ({ signal }) => fetchRemovedPeople(eventId!, signal),
  });

/** Whether to ask about an invite again: after a dropped connection or a server error, never after a refusal (4xx) or a timeout. */
const retryInvite = (failureCount: number, error: unknown) =>
  failureCount < 2 && !isTimeoutError(error) && !(isApiError(error) && (error.status ?? 500) < 500);

export const fetchInvitePreview = async (token: string, signal?: AbortSignal): Promise<InvitePreviewResponseDto> => {
  const { data } = await eventsControllerPreviewInvite({ path: { token }, signal, throwOnError: true });
  return unwrapEnvelope(data);
};

/**
 * The invite behind an invite token. Previews share join's rate limit
 * budget, so a refusal (4xx) is never retried and a return to the app doesn't
 * refetch; only a dropped connection or a server error is retried. A closed
 * invite is forgotten, so each opening asks again: the person may have left
 * the event, or been removed from it, since the last one.
 */
export const useInvitePreviewQuery = (token: string | undefined) =>
  useQuery({
    queryKey: eventsKeys.invitePreview(token ?? ""),
    enabled: Boolean(token),
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: retryInvite,
    queryFn: ({ signal }) => fetchInvitePreview(token!, signal),
  });

/**
 * What an invite says to someone who isn't signed in: the event's name, day and
 * host, and whether it has closed. It doesn't say whether the invite lets them
 * add photos. Asked for like the preview: each opening asks again. Pass `asks`
 * false once they have signed in: it asks nothing, but still has what it said.
 */
export const usePublicInviteQuery = (token: string | undefined, asks: boolean) =>
  useQuery({
    queryKey: eventsKeys.publicInvite(token ?? ""),
    enabled: asks && Boolean(token),
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: retryInvite,
    queryFn: async ({ signal }): Promise<PublicInviteResponseDto> => {
      const { data } = await publicInvitesControllerFindOne({ path: { token: token! }, signal, throwOnError: true });
      return unwrapEnvelope(data);
    },
  });
