import { useAuth } from "@/context/auth-context";
import { useIsMounted } from "@/hooks/use-is-mounted";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorCode, getErrorMessage, isApiError } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRemoveAvatarMutation, useSetAvatarMutation } from "../api/mutations";
import { prepareAvatarImage } from "../lib/avatar-image";

/**
 * Set, change or remove the profile photo from account settings. The person
 * frames the photo in the round crop; it is cropped square and re-encoded as
 * JPEG on device before upload, which also converts HEIC from the camera roll.
 */
export const useChangeAvatar = () => {
  const { t } = useTranslation(["you", "common"]);
  const { user } = useAuth();
  const setAvatarMutation = useSetAvatarMutation();
  const removeAvatarMutation = useRemoveAvatarMutation();
  const [isPreparing, setIsPreparing] = useState(false);
  // The photo being framed in the crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const picker = usePickPhoto();
  const inFlight = useRef(false);
  const isMounted = useIsMounted();
  // A 429 says how long to wait; asking again before then only extends the wait.
  const rateLimitedUntil = useRef(0);

  const hasAvatar = Boolean(user?.details?.avatarUrl);
  const isUpdatingAvatar = isPreparing || setAvatarMutation.isPending || removeAvatarMutation.isPending;

  const showRateLimited = () => {
    const seconds = Math.max(1, Math.ceil((rateLimitedUntil.current - Date.now()) / 1000));
    Alert.alert(
      t("photo.rateLimitedTitle"),
      seconds < 60
        ? t("common:tryAgainIn.seconds", { count: seconds })
        : t("common:tryAgainIn.minutes", { count: Math.ceil(seconds / 60) }),
    );
  };

  const run = async (title: string, action: () => Promise<void>) => {
    if (inFlight.current) return;
    if (Date.now() < rateLimitedUntil.current) {
      showRateLimited();
      return;
    }
    inFlight.current = true;

    try {
      await action();
    } catch (error) {
      if (!isMounted()) return;
      if (getErrorCode(error) === "RATE_LIMIT_EXCEEDED") {
        const seconds = (isApiError(error) && error.retryAfterSeconds) || 60;
        rateLimitedUntil.current = Date.now() + seconds * 1000;
        showRateLimited();
        return;
      }
      if (offerSignInAgain(error)) return;
      Alert.alert(title, getErrorMessage(error, t("common:actions.tryAgain")));
    } finally {
      setIsPreparing(false);
      inFlight.current = false;
    }
  };

  const pickFrom = async (source: PhotoSource) => {
    // Don't ask for a photo that couldn't be uploaded yet.
    if (Date.now() < rateLimitedUntil.current) {
      showRateLimited();
      return;
    }
    try {
      const photo = await picker.pick(source);
      if (photo) setPicked(photo);
    } catch (error) {
      Alert.alert(t("photo.updateFailed"), getErrorMessage(error, t("common:actions.tryAgain")));
    }
  };

  const upload = (photo: PickedImage, crop: CropRect) =>
    run(t("photo.updateFailed"), async () => {
      setIsPreparing(true);
      const image = await prepareAvatarImage(photo, crop);
      await setAvatarMutation.mutateAsync(image);
    });

  const removeAvatar = () =>
    run(t("photo.removeFailed"), async () => {
      await removeAvatarMutation.mutateAsync();
    });

  const handleChangeAvatar = () => {
    if (isUpdatingAvatar) return;
    picker.openMenu({
      title: t("photo.menuTitle"),
      onPick: (source) => void pickFrom(source),
      remove: hasAvatar ? { label: t("photo.remove"), onPress: removeAvatar } : undefined,
    });
  };

  return {
    hasAvatar,
    isUpdatingAvatar,
    handleChangeAvatar,
    avatarCrop: {
      photo: picked,
      onCancel: () => setPicked(null),
      onUse: (crop: CropRect) => {
        if (!picked) return;
        setPicked(null);
        void upload(picked, crop);
      },
    },
  };
};
