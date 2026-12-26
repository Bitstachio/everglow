import { useAccessAlert } from "@/hooks/use-access-alert";
import { pickFromPhotos } from "@/lib/pick-from-photos";
import type { PickedImage } from "@/lib/prepare-image";
import * as ImagePicker from "expo-image-picker";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";

export type PhotoSource = "camera" | "library";

// Never cropped by the system: iOS's editor only crops square, so the app's crop frames every shape.
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };

type PhotoMenu = {
  title: string;
  /** Called with the source the person chose. */
  onPick: (source: PhotoSource) => void;
  /** A destructive last option, when there is a photo to remove. */
  remove?: { label: string; onPress: () => void };
};

/**
 * Asking for a photo, the same way everywhere: the take / choose menu, the
 * camera's permission and its refusal, and the system picker. Choosing from
 * Photos asks for nothing: the system's picker runs outside the app and hands
 * over only what the person picks. The caller frames the picked photo in
 * `PhotoCropModal`.
 */
export const usePickPhoto = () => {
  const { t } = useTranslation("common");
  const showAccessAlert = useAccessAlert();

  /** The picked photo, or null when the camera is refused or the picker is cancelled. Throws if the picker fails. */
  const pick = async (source: PhotoSource): Promise<PickedImage | null> => {
    if (source === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      showAccessAlert("camera");
      return null;
    }
    const result =
      source === "camera" ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS) : await pickFromPhotos(PICKER_OPTIONS);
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
