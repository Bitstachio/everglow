import { usePathname } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "@/context/auth-context";
import { useNotificationTaps } from "../hooks/use-notification-taps";
import { useOpenEventReload } from "../hooks/use-open-event-reload";
import { usePushRegistration } from "../hooks/use-push-registration";
import { setOpenPath } from "../lib/foreground";
import { setUpNotifications } from "../lib/set-up-notifications";
import { keepShownOnlyFor } from "../lib/shown-notifications";

/** Push for the signed-in account: registering this phone, and opening what a tap is about (docs/notifications.md). */
export const NotificationsProvider = () => {
  const pathname = usePathname();
  const userId = useAuth().user?.id;
  useEffect(() => setUpNotifications(), []);
  useEffect(() => setOpenPath(pathname), [pathname]);
  useEffect(() => {
    if (userId) keepShownOnlyFor(userId);
  }, [userId]);
  usePushRegistration();
  useNotificationTaps();
  useOpenEventReload();
  return null;
};
