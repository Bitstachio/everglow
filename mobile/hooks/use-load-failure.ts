import { useIsOnline } from "@/hooks/use-is-online";
import i18n from "@/i18n/instance";
import { createConnectionError, getErrorMessage, isApiError } from "@/lib/api/errors";
import type { FetchStatus } from "@tanstack/react-query";

/** Why a screen has nothing to show: no network, no answer, or what the API said. */
export type LoadFailure = {
  /** The phone has no network. With one, a request nothing answered says so in `message`. */
  offline: boolean;
  message: string;
  /** The API won't show it to this person (403), or it's gone (404): trying again can't help. */
  refused?: boolean;
};

type LoadQuery = {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  fetchStatus: FetchStatus;
};

/**
 * The failure a screen shows in place of its content, or null while it loads
 * or has loaded. Offline, React Query pauses a first load instead of failing
 * it, so a paused first load counts as offline too; otherwise the screen
 * would spin until the network came back. Pass every query the screen waits
 * for (an event and its members, say): the first that failed decides. Pass
 * `hasContent` when the screen still has something to show (a refresh failed
 * behind it).
 */
export const useLoadFailure = (queries: LoadQuery | LoadQuery[], hasContent = false): LoadFailure | null => {
  const isOnline = useIsOnline();
  if (hasContent) return null;
  const list = Array.isArray(queries) ? queries : [queries];
  if (list.some((query) => query.isPending && query.fetchStatus === "paused")) {
    return { offline: true, message: getErrorMessage(createConnectionError(null)) };
  }
  const failed = list.find((query) => query.isError);
  if (!failed) return null;
  const refused = isApiError(failed.error) && [403, 404].includes(failed.error.status ?? 0);
  return {
    refused,
    offline: !refused && !isOnline,
    // Not from the API (a thrown bug, a bad response): the generic line, not "An unexpected error occurred".
    message: getErrorMessage(failed.error, i18n.t("error.generic", { ns: "common" })),
  };
};
