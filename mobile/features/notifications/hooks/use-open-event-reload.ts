import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { openEventIn } from "../lib/foreground";

/** What the API is asked for about one event: the event, its people, its photos, its reports. */
const isAbout = (eventId: string, [request]: QueryKey) =>
  (request as { path?: { eventId?: string } } | undefined)?.path?.eventId?.toLowerCase() === eventId;

/**
 * A notification about the event on screen shows no banner, so the page itself
 * has to show what is new. Only that event is loaded again: Home, underneath,
 * would show an alert if its own reload failed.
 */
export const useOpenEventReload = () => {
  const queryClient = useQueryClient();

  useEffect(() => {
    const listener = Notifications.addNotificationReceivedListener((notification) => {
      const eventId = openEventIn(notification);
      if (!eventId) return;
      void queryClient.invalidateQueries(
        { refetchType: "active", predicate: ({ queryKey }) => isAbout(eventId, queryKey) },
        { cancelRefetch: false },
      );
    });
    return () => listener.remove();
  }, [queryClient]);
};
