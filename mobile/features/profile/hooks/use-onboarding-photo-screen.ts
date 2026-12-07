import { useBlockHardwareBack } from "@/hooks/use-block-hardware-back";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorMessage } from "@/lib/api/errors";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useSetAvatarMutation } from "../api/mutations";
import { prepareAvatarImage } from "../lib/avatar-image";
import { useProfileCard } from "./use-profile-card";

/**
 * Your photo, the last onboarding step. Onboarding is already complete; the
 * photo is optional. The picked photo is framed in the round crop, and Use
 * uploads it and goes on to the finished card; Skip goes there without one.
 * There is no going back to name and username, Android's system back included.
 */
export const useOnboardingPhotoScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const { card } = useProfileCard();
  const picker = usePickPhoto();
  const setAvatar = useSetAvatarMutation();
  // The photo being framed in the crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const isSaving = isPreparing || setAvatar.isPending;
  useBlockHardwareBack();

  const pick = async (source: PhotoSource) => {
    try {
      const photo = await picker.pick(source);
      if (photo) setPicked(photo);
    } catch {
      Alert.alert(t("photo.failedTitle"), t("common:actions.tryAgain"));
    }
  };

  const saveFramed = async (crop: CropRect) => {
    if (!picked || isSaving) return;
    setIsPreparing(true);
    try {
      const image = await prepareAvatarImage(picked, crop);
      await setAvatar.mutateAsync(image);
      setPicked(null);
      router.replace("/onboarding/ready");
    } catch (err) {
      // The crop stays open so they can try again or cancel.
      Alert.alert(t("photo.failedTitle"), getErrorMessage(err, t("common:actions.tryAgain")));
    } finally {
      setIsPreparing(false);
    }
  };

  return {
    card,
    takePhoto: () => void pick("camera"),
    chooseFromLibrary: () => void pick("library"),
    skip: () => router.replace("/onboarding/ready"),
    crop: {
      photo: picked,
      isSaving,
      onCancel: () => setPicked(null),
      onUse: (crop: CropRect) => void saveFramed(crop),
    },
  };
};
