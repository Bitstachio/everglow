import { useIsMounted } from "@/hooks/use-is-mounted";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorMessage } from "@/lib/api/errors";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { prepareCoverImage, type CoverImage } from "../lib/cover-image";

/**
 * The new event's cover. The person frames it at 16:9, then it is cropped
 * and re-encoded on the device, and uploaded once the event has been created.
 */
export const useNewEventCover = () => {
  const { t } = useTranslation(["create", "common"]);
  const [cover, setCover] = useState<CoverImage | null>(null);
  // The photo being framed in the cover crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const picker = usePickPhoto();
  const isMounted = useIsMounted();

  const pick = async (source: PhotoSource) => {
    try {
      const photo = await picker.pick(source);
      if (photo) setPicked(photo);
    } catch (error) {
      Alert.alert(t("cover.didntTakeTitle"), getErrorMessage(error, t("common:actions.tryAgain")));
    }
  };

  const prepare = async (photo: PickedImage, crop: CropRect) => {
    setPicked(null);
    setIsPreparing(true);
    try {
      setCover(await prepareCoverImage(photo, crop));
    } catch {
      if (isMounted()) Alert.alert(t("cover.failed"));
    } finally {
      setIsPreparing(false);
    }
  };

  return {
    cover,
    isPreparing,
    menu: picker.menu,
    crop: {
      photo: picked,
      onCancel: () => setPicked(null),
      onUse: (crop: CropRect) => {
        if (picked) void prepare(picked, crop);
      },
    },
    onPickCover: () => {
      if (isPreparing) return;
      picker.openMenu({
        title: t("cover.menuTitle"),
        onPick: (source) => void pick(source),
        // Not saved anywhere yet, so there is nothing to ask.
        remove: cover ? { label: t("cover.remove"), onPress: () => setCover(null) } : undefined,
      });
    },
  };
};
