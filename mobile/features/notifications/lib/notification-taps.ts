import { File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import type { Href } from "expo-router";
import { notificationRoute } from "./notification-route";

/**
 * Taps already handled, the newest last, by the API's `notificationId` (or
 * the system's id when there is none), so one notification opens once whether
 * it reached the app at launch or while it was running. On disk too: an app
 * that a notification started and Android then closed gets the same tap again
 * when it is opened from the recent apps, even if others were tapped since.
 */
let handled: string[] | null = null;
const handledFile = () => new File(Paths.document, "notifications-opened.json");

/** More than anyone taps before the app starts from its icon again. */
const KEEP = 50;

const readHandled = (): string[] => {
  try {
    const file = handledFile();
    const ids = file.exists ? (JSON.parse(file.textSync()) as { ids?: unknown }).ids : null;
    return Array.isArray(ids) ? (ids as string[]) : [];
  } catch {
    return [];
  }
};

/** False when it was handled before. */
const handleOnce = (key: string): boolean => {
  handled ??= readHandled();
  if (handled.includes(key)) return false;
  handled = [...handled, key].slice(-KEEP);
  try {
    handledFile().write(JSON.stringify({ ids: handled }));
  } catch {
    // Can't write: it is known until the app closes.
  }
  return true;
};

const tapKey = ({ notification }: Notifications.NotificationResponse): string => {
  const { identifier, content } = notification.request;
  const id = (content.data as { notificationId?: unknown } | null)?.notificationId;
  return typeof id === "string" && id ? id : identifier;
};

/** Where a tap opens, once per notification. Null for a tap already handled, an action button, or no known screen. */
export const takeTap = (response: Notifications.NotificationResponse): Href | null => {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  if (!handleOnce(tapKey(response))) return null;
  return notificationRoute(response.notification.request.content.data);
};

/** Done with the last tap, so it doesn't come back. */
export const clearLastTap = (): void => {
  try {
    Notifications.clearLastNotificationResponse();
  } catch {
    // Not available here (web): nothing is kept.
  }
};

/** The account left this phone: a tap it hadn't opened yet never opens for the next one. */
export const forgetTaps = (): void => {
  handled = [];
  try {
    const file = handledFile();
    if (file.exists) file.delete();
  } catch {
    // Left behind, it only holds ids that never come again.
  }
  clearLastTap();
};
