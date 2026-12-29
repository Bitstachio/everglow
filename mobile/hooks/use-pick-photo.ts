import { useAccessAlert } from "@/hooks/use-access-alert";
import { pickFromPhotos } from "@/lib/pick-from-photos";
import type { PickedImage } from "@/lib/prepare-image";
import * as ImagePicker from "expo-image-picker";
import { Camera, Image, Trash, type Icon } from "phosphor-react-native";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export type PhotoSource = "camera" | "library";

// Never cropped by the system: iOS's editor only crops square, so the app's crop frames every shape.
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };

/** Asked before the option runs, in the same sheet. */
type Question = { title: string; body: string };

type PhotoOption = { label: string; icon: Icon; danger?: boolean; question?: Question; run: () => void };

type PhotoMenu = {
  /** What the photo is, for a screen reader. */
  title: string;
  /** Called with the source the person chose. */
  onPick: (source: PhotoSource) => void;
  /** The last option, when there is a photo to remove. One that is already saved comes with a `question`. */
  remove?: { label: string; question?: Question; onPress: () => void };
};

/** What `PhotoMenuSheet` draws. */
export type PhotoMenuSheetProps = {
  visible: boolean;
  title: string;
  options: PhotoOption[];
  /** The option whose question is being asked. */
  asking: (PhotoOption & { question: Question }) | null;
  onChoose: (option: PhotoOption) => void;
  onClose: () => void;
  onClosed: () => void;
};

const NO_MENU: Pick<PhotoMenuSheetProps, "title" | "options"> = { title: "", options: [] };

/**
 * Asking for a photo, the same way everywhere: the take / choose menu, the
 * camera's permission and its refusal, and the system picker. Choosing from
 * Photos asks for nothing: the system's picker runs outside the app and hands
 * over only what the person picks. The caller draws `menu` as a
 * `PhotoMenuSheet`, and frames the picked photo in `PhotoCropModal`.
 */
export const usePickPhoto = () => {
  const { t } = useTranslation("common");
  const showAccessAlert = useAccessAlert();
  const [shown, setShown] = useState(NO_MENU);
  const [visible, setVisible] = useState(false);
  const [asking, setAsking] = useState<PhotoMenuSheetProps["asking"]>(null);
  // Runs once the sheet has gone: the iPhone drops a picker or a camera that opens before that.
  const afterMenu = useRef<(() => void) | null>(null);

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
    afterMenu.current = null;
    setAsking(null);
    setShown({
      title,
      options: [
        { label: t("picker.take"), icon: Camera, run: () => onPick("camera") },
        { label: t("picker.choose"), icon: Image, run: () => onPick("library") },
        ...(remove
          ? [{ label: remove.label, icon: Trash, danger: true, question: remove.question, run: remove.onPress }]
          : []),
      ],
    });
    setVisible(true);
  };

  const menu: PhotoMenuSheetProps = {
    ...shown,
    visible,
    asking,
    onChoose: (option) => {
      const { question } = option;
      if (question && !asking) {
        setAsking({ ...option, question });
        return;
      }
      afterMenu.current = option.run;
      setVisible(false);
    },
    onClose: () => setVisible(false),
    onClosed: () => {
      const run = afterMenu.current;
      afterMenu.current = null;
      setAsking(null);
      run?.();
    },
  };

  return { pick, openMenu, menu };
};
