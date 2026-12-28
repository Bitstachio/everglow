import { skipToken, useQuery, type QueryClient } from "@tanstack/react-query";
import { getErrorCode } from "@/lib/api/errors";
import { photosGone } from "../lib/event-page";
import type { EventResponseDto } from "../types";
import { eventsKeys, type Refusable } from "./keys";

/** The API's refusals of someone who isn't in the event any more, or once it's gone. */
const NO_ACCESS_CODES = new Set(["FORBIDDEN", "NOT_FOUND"]);

/** Whether the API said it isn't theirs to see (403) or is gone (404), so the event also leaves Home's list. */
export const isRefusal = (error: unknown) => NO_ACCESS_CODES.has(getErrorCode(error) ?? "");

/** Whether no copy may show until the API answers with it: a refusal, or an account that may see nothing for now. */
const hidesCopies = (error: unknown) => isRefusal(error) || getErrorCode(error) === "ACCOUNT_SUSPENDED";

export const forgetRefusal = (queryClient: QueryClient, what: Refusable, eventId: string) => {
  const queryKey = eventsKeys.refused(what, eventId);
  if (queryClient.getQueryData(queryKey)) queryClient.setQueryData(queryKey, false);
};

/**
 * Reads an event or its photos, and remembers when the API refuses them. React
 * Query keeps only the last error, beside the data from before: a reload that
 * gets no answer would replace the refusal, and that data would show again.
 */
export const readRemembering = async <T>(
  queryClient: QueryClient,
  what: Refusable,
  eventId: string,
  signal: AbortSignal,
  read: Promise<T>,
): Promise<T> => {
  try {
    const answer = await read;
    if (!signal.aborted) forgetRefusal(queryClient, what, eventId);
    return answer;
  } catch (error) {
    // A cancelled read says nothing: a newer one asks, or the account it was for has signed out.
    if (hidesCopies(error) && !signal.aborted) queryClient.setQueryData(eventsKeys.refused(what, eventId), true);
    throw error;
  }
};

/** Whether the API refused it and hasn't answered with it since: no copy of it may show, on any page. */
export const useIsRefused = (what: Refusable, eventId: string | undefined): boolean =>
  useQuery<boolean>({
    queryKey: eventsKeys.refused(what, eventId ?? ""),
    queryFn: skipToken,
    // The copies it speaks for may outlive the page.
    gcTime: Infinity,
  }).data === true;

/** Whether this phone may still show the event's photos: not once it closed or was suspended, or the API refused them. */
export const useMayShowPhotos = (eventId: string | undefined, event: EventResponseDto | null | undefined): boolean => {
  const eventRefused = useIsRefused("event", eventId);
  const photosRefused = useIsRefused("photos", eventId);
  return !eventRefused && !photosRefused && !(event && photosGone(event));
};
