import { useTranslation } from "react-i18next";
import { Alert, Linking } from "react-native";

// Names what is off and how to turn it on.
const DENIED = {
  camera: { title: "access.cameraTitle", message: "access.camera" },
  savePhotos: { title: "access.savePhotosTitle", message: "access.savePhotos" },
} as const;

/** What to show when the phone refuses the camera or saving to Photos: the same alert everywhere, with a way to Settings. */
export const useAccessAlert = () => {
  const { t } = useTranslation("common");
  return (denied: keyof typeof DENIED) =>
    Alert.alert(t(DENIED[denied].title), t(DENIED[denied].message), [
      { text: t("actions.notNow"), style: "cancel" },
      { text: t("actions.openSettings"), onPress: () => void Linking.openSettings() },
    ]);
};
