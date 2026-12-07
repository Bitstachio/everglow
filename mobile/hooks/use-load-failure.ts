import { useIsOnline } from "@/hooks/use-is-online";
import { createConnectionError, getErrorMessage, isConnectionError } from "@/lib/api/errors";
import type { FetchStatus } from "@tanstack/react-query";

/** Why a screen has nothing to show: no connection, or what the API said. */
export type LoadFailure = { offline: boolean; message: string };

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
 * would spin until the network came back. Pass `hasContent` when the screen
 * still has something to show (a refresh failed behind it).
 */
export const useLoadFailure = (query: LoadQuery, hasContent = false): LoadFailure | null => {
  const isOnline = useIsOnline();
  if (hasContent) return null;
  if (query.isPending && query.fetchStatus === "paused") {
    return { offline: true, message: getErrorMessage(createConnectionError(null)) };
  }
  if (!query.isError) return null;
  return {
    offline: !isOnline || isConnectionError(query.error),
    message: getErrorMessage(query.error),
  };
};
