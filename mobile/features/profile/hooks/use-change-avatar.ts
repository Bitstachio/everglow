import { useAuth } from "@/context/auth-context";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorCode, getErrorMessage, isApiError } from "@/lib/api/errors";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useRef, useState } from "react";
import { Alert } from "react-native";
import { useRemoveAvatarMutation, useSetAvatarMutation } from "../api/mutations";
import { prepareAvatarImage } from "../lib/avatar-image";

const formatWait = (seconds: number) => (seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`);

/**
 * Set, change or remove the profile photo from account settings. The person
 * frames the photo in the round crop; it is cropped square and re-encoded as
 * JPEG on device before upload, which also converts HEIC from the camera roll.
 */
export const useChangeAvatar = () => {
  const { user } = useAuth();
  const setAvatarMutation = useSetAvatarMutation();
  const removeAvatarMutation = useRemoveAvatarMutation();
  const [isPreparing, setIsPreparing] = useState(false);
  // The photo being framed in the crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const picker = usePickPhoto();
  const inFlight = useRef(false);
  // A 429 says how long to wait; asking again before then only extends the wait.
  const rateLimitedUntil = useRef(0);

  const hasAvatar = Boolean(user?.details?.avatarUrl);
  const isUpdatingAvatar = isPreparing || setAvatarMutation.isPending || removeAvatarMutation.isPending;

  const showRateLimited = () => {
    const seconds = Math.max(1, Math.ceil((rateLimitedUntil.current - Date.now()) / 1000));
    Alert.alert("Too many photo changes", `Please try again in ${formatWait(seconds)}.`);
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
      if (getErrorCode(error) === "RATE_LIMIT_EXCEEDED") {
        const seconds = (isApiError(error) && error.retryAfterSeconds) || 60;
        rateLimitedUntil.current = Date.now() + seconds * 1000;
        showRateLimited();
        return;
      }
      Alert.alert(title, getErrorMessage(error, "Please try again."));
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
      Alert.alert("Could not update photo", getErrorMessage(error, "Please try again."));
    }
  };

  const upload = (photo: PickedImage, crop: CropRect) =>
    run("Could not update photo", async () => {
      setIsPreparing(true);
      const image = await prepareAvatarImage(photo, crop);
      await setAvatarMutation.mutateAsync(image);
    });

  const removeAvatar = () =>
    run("Could not remove photo", async () => {
      await removeAvatarMutation.mutateAsync();
    });

  const handleChangeAvatar = () => {
    if (isUpdatingAvatar) return;
    picker.openMenu({
      title: "Profile Photo",
      onPick: (source) => void pickFrom(source),
      remove: hasAvatar ? { label: "Remove Photo", onPress: removeAvatar } : undefined,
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
