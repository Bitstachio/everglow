import { useIsOnline } from "@/hooks/use-is-online";
import { useState } from "react";

/**
 * Pull to refresh, for a list's `RefreshControl`. `refreshing` is true from
 * the pull until `refresh` settles.
 *
 * Don't pass a query's `isRefetching` to `RefreshControl` instead: that is
 * also true for a refetch nobody asked for (coming back to the app, after a
 * change), and iOS moves the list down by the spinner's height each time it
 * turns on.
 */
export const usePullRefresh = (refresh: () => Promise<unknown>) => {
  const isOnline = useIsOnline();
  const [refreshing, setRefreshing] = useState(false);
  // Offline, React Query holds a refetch until the network is back, so it would spin until then.
  if (refreshing && !isOnline) setRefreshing(false);

  const onRefresh = () => {
    const stop = () => setRefreshing(false);
    setRefreshing(true);
    void refresh().then(stop, stop);
  };

  return { refreshing: refreshing && isOnline, onRefresh };
};
