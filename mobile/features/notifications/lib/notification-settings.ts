import { applicationId } from "expo-application";
import { Linking, Platform } from "react-native";

/** Opens the phone's settings where notifications are switched: Android's own page for them, else Everglow's page. Never throws. */
export const openNotificationSettings = async (): Promise<void> => {
  try {
    if (Platform.OS === "android" && applicationId) {
      return await Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [
        { key: "android.provider.extra.APP_PACKAGE", value: applicationId },
      ]);
    }
  } catch {
    // A phone without that page (Android 7): the app's page has them too.
  }
  await Linking.openSettings().catch(() => undefined);
};
