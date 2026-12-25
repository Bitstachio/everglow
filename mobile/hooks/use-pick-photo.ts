import type { PickedImage } from "@/lib/prepare-image";
import * as ImagePicker from "expo-image-picker";
import { useTranslation } from "react-i18next";
import { Alert, Linking } from "react-native";

export type PhotoSource = "camera" | "library";

// Never cropped by the system: iOS's editor only crops square, so the app's crop frames every shape.
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };

// The refusal names what is off and how to turn it on.
const DENIED = {
  camera: { title: "picker.cameraDeniedTitle", message: "picker.cameraDenied" },
  library: { title: "picker.libraryDeniedTitle", message: "picker.libraryDenied" },
} as const;

type PhotoMenu = {
  title: string;
  /** Called with the source the person chose. */
  onPick: (source: PhotoSource) => void;
  /** A destructive last option, when there is a photo to remove. */
  remove?: { label: string; onPress: () => void };
};

/**
 * Asking for a photo, the same way everywhere: the take / choose menu, the
 * permission request and its refusal (with a way to Settings), and the system
 * picker. The caller frames
 * the picked photo in `PhotoCropModal`.
 */
export const usePickPhoto = () => {
  const { t } = useTranslation("common");

  /** The picked photo, or null when permission is refused or the picker is cancelled. Throws if the picker fails. */
  const pick = async (source: PhotoSource): Promise<PickedImage | null> => {
    const permission =
      source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(t(DENIED[source].title), t(DENIED[source].message), [
        { text: t("actions.notNow"), style: "cancel" },
        { text: t("actions.openSettings"), onPress: () => void Linking.openSettings() },
      ]);
      return null;
    }
    const result =
      source === "camera"
        ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
        : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
    const asset = result.canceled ? null : result.assets[0];
    return asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null;
  };

  const openMenu = ({ title, onPick, remove }: PhotoMenu) => {
    Alert.alert(
      title,
      undefined,
      [
        { text: t("picker.take"), onPress: () => onPick("camera") },
        { text: t("picker.choose"), onPress: () => onPick("library") },
        ...(remove ? [{ text: remove.label, style: "destructive" as const, onPress: remove.onPress }] : []),
        { text: t("actions.cancel"), style: "cancel" as const },
      ],
      // Android shows three buttons at most, so with Remove there is no Cancel: back or a tap outside closes it.
      { cancelable: true },
    );
  };

  return { pick, openMenu };
};
