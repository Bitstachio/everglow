import type * as Notifications from "expo-notifications";
import { notificationRoute, eventIdOf } from "./notification-route";

/** The path on screen, kept by the notifications provider. */
let openPath: string | null = null;

export const setOpenPath = (path: string | null): void => {
  openPath = path;
};

/** The event on screen, when that is the one a notification is about. */
export const openEventIn = (notification: Notifications.Notification): string | null => {
  const route = notificationRoute(notification.request.content.data);
  const eventId = eventIdOf(typeof route === "string" ? route : null);
  return eventId === eventIdOf(openPath) ? eventId : null;
};

/**
 * A notification that arrives while the app is open: a quiet banner, and
 * always an entry in the list. No banner about the roll already on screen,
 * which loads what is new instead (`use-open-event-reload.ts`).
 */
export const foregroundBehavior = (notification: Notifications.Notification): Notifications.NotificationBehavior => ({
  shouldShowBanner: openEventIn(notification) === null,
  shouldShowList: true,
  shouldPlaySound: false,
  shouldSetBadge: false,
});
