import { requireNativeModule } from "expo";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import i18n from "@/i18n/instance";

/**
 * The Android channels pushes go to, one per kind of notification, matching
 * the 14.9 Notes toggles. The API sends a type's catalogue `channel` as
 * Expo's `channelId`, so ids must match it. Android fixes a channel's
 * importance once the phone has created it: a new importance needs a new id.
 */
export const NOTIFICATION_CHANNELS = [
  // Account notices, TEST, and required removal notices.
  { id: "account", name: "notes.channels.account", importance: Notifications.AndroidImportance.HIGH },
  // Organizer reports to check, and a photo that just hid.
  { id: "reports", name: "notes.channels.reports", importance: Notifications.AndroidImportance.HIGH },
  // An event's gallery just opened.
  { id: "event_opens", name: "notes.channels.event_opens", importance: Notifications.AndroidImportance.HIGH },
  // The day before an event closes (and 7 days before for longer events).
  { id: "event_closing", name: "notes.channels.event_closing", importance: Notifications.AndroidImportance.HIGH },
  // Others added photos to an event. It can wait: a sound, but nothing over what the person is doing.
  { id: "new_photos", name: "notes.channels.new_photos", importance: Notifications.AndroidImportance.DEFAULT },
] as const;

/** Channels earlier builds created. Deleting a missing one is harmless. */
const RETIRED_CHANNEL_IDS = ["default"];

export type PushPermission = "granted" | "denied" | "undetermined";

/** The Expo project push tokens are issued for (`app.json`, docs/notifications.md §6). Null when the app names none. */
export const pushProjectId = (): string | null => {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
};

/**
 * Where the system stands. Provisional (quiet) delivery on iOS counts as allowed.
 * Android 13+ says "denied" until the app has asked, and can then still show its
 * prompt, so there only a "denied" that can't be asked again is one.
 */
export const readPushPermission = async (): Promise<PushPermission> => {
  const { granted, status, canAskAgain, ios } = await Notifications.getPermissionsAsync();
  if (granted || ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return "granted";
  if (status !== Notifications.PermissionStatus.DENIED) return "undetermined";
  return Platform.OS === "android" && canAskAgain ? "undetermined" : "denied";
};

/** Shows the system prompt. True when the person allowed notifications. */
export const askPushPermission = async (): Promise<boolean> => {
  await ensureAndroidChannels();
  const { granted } = await Notifications.requestPermissionsAsync();
  return granted;
};

/** Android 13+ asks for permission only once a channel exists. */
export const ensureAndroidChannels = async (): Promise<void> => {
  if (Platform.OS !== "android") return;
  await Promise.all(
    NOTIFICATION_CHANNELS.map(({ id, name, importance }) =>
      Notifications.setNotificationChannelAsync(id, { name: i18n.t(name, { ns: "common" }), importance }),
    ),
  );
  await Promise.all(RETIRED_CHANNEL_IDS.map((id) => Notifications.deleteNotificationChannelAsync(id)));
};

/**
 * The EAS project id when this phone can have a push token: a real device,
 * an app with an EAS project, and notifications allowed. Null otherwise.
 * Never asks for permission.
 */
export const pushProjectIfAllowed = async (): Promise<string | null> => {
  if (!Device.isDevice) return null;
  const projectId = pushProjectId();
  if (!projectId) return null;
  return (await readPushPermission()) === "granted" ? projectId : null;
};

/**
 * This phone's APNs or FCM token. Natively, every fetch also fires the push
 * token listeners, so never call it from one: pass the listener's token on.
 */
export const getDevicePushToken = async (): Promise<Notifications.DevicePushToken> => {
  await ensureAndroidChannels();
  return Notifications.getDevicePushTokenAsync();
};

/** The part of expo-notifications that keeps whether Expo's own registration is on. */
type ExpoRegistration = { setRegistrationInfoAsync: (info: string) => Promise<void> };

/**
 * Stops every push to this phone, without the API. iOS does it at once; Android
 * has Google drop the device token, which needs a network and fails without one.
 * Expo's own registration goes off first: it runs at every launch, and would
 * give Expo a new device token for the same Expo push token. Getting an Expo
 * push token (below) turns both on again.
 *
 * Written natively, because setAutoServerRegistrationEnabledAsync(false) always
 * fails on iOS before expo-notifications 59.0.0 (expo/expo#54430). From that
 * version on, call it here instead.
 */
export const switchPushOff = async (): Promise<void> => {
  const expoRegistration = requireNativeModule<ExpoRegistration>("NotificationsServerRegistrationModule");
  await expoRegistration.setRegistrationInfoAsync(JSON.stringify({ isEnabled: false }));
  await Notifications.unregisterForNotificationsAsync();
};

/** The Expo push token for a device token. Handing it over keeps Expo from fetching (and emitting) it again. */
export const getExpoPushToken = async (
  projectId: string,
  devicePushToken: Notifications.DevicePushToken,
): Promise<string> => {
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken });
  return data;
};
