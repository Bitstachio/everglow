import { useTranslation } from "react-i18next";
import { Alert, Linking, Platform } from "react-native";

// Names what is off and how to turn it on.
const DENIED = {
  camera: { title: "access.cameraTitle", message: "access.camera" },
  storage: { title: "access.storageTitle", message: "access.storage" },
  savePhotos: { title: "access.savePhotosTitle", message: "access.savePhotos" },
  // Android 10 and older, the only ones that ask: Settings calls it storage there.
  savePhotosAndroid: { title: "access.storageTitle", message: "access.savePhotosStorage" },
} as const;

/** What to show when the phone refuses the camera, storage or saving to Photos: the same alert everywhere, with a way to Settings. */
export const useAccessAlert = () => {
  const { t } = useTranslation("common");
  return (denied: "camera" | "storage" | "savePhotos") => {
    const { title, message } =
      DENIED[denied === "savePhotos" && Platform.OS === "android" ? "savePhotosAndroid" : denied];
    Alert.alert(t(title), t(message), [
      { text: t("actions.notNow"), style: "cancel" },
      { text: t("actions.openSettings"), onPress: () => void Linking.openSettings() },
    ]);
  };
};
