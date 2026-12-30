import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { requestNotificationPermission } from "../lib/notification-permission";
import { openNotificationSettings } from "../lib/notification-settings";
import { rememberAsked } from "../lib/notes-offer";
import { readPushPermission, type PushPermission } from "../lib/push";

/**
 * Notifications on this phone, for their row on You. `isOn` is undefined until the phone has said, and follows every
 * return to the app, from its Settings too. A tap asks where the phone still can, and opens its Settings otherwise.
 * "Not now" after joining an event doesn't count here: whoever taps wants to be asked.
 */
export const useNotificationsRow = () => {
  const [permission, setPermission] = useState<PushPermission>();
  const lastRead = useRef(0);
  const isBusy = useRef(false);

  const read = useCallback(async () => {
    const id = ++lastRead.current;
    const now = await readPushPermission().catch(() => undefined);
    // An answer that a newer one overtook may be out of date.
    if (id === lastRead.current) setPermission(now);
    return now;
  }, []);

  useEffect(() => {
    void read();
    const appState = AppState.addEventListener("change", (state) => state === "active" && void read());
    return () => appState.remove();
  }, [read]);

  /** False when the phone couldn't ask. */
  const ask = async (): Promise<boolean> => {
    try {
      // Allowed: this phone registers on its own (use-push-registration).
      await requestNotificationPermission();
    } catch {
      return false;
    }
    // Joining or creating an event doesn't ask again.
    rememberAsked();
    await read();
    return true;
  };

  const onPress = async () => {
    if (isBusy.current) return;
    isBusy.current = true;
    const asked = (await read()) === "undetermined" && (await ask());
    if (!asked) await openNotificationSettings();
    isBusy.current = false;
  };

  return { isOn: permission ? permission === "granted" : undefined, onPress: () => void onPress() };
};
