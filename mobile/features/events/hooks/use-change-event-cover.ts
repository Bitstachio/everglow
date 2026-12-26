import { useIsMounted } from "@/hooks/use-is-mounted";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorCode, getErrorMessage, isApiError } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRemoveEventCoverMutation, useSetEventCoverMutation } from "../api/mutations";
import { prepareCoverImage } from "../lib/cover-image";

/**
 * Set, change or remove an event's cover from event settings. The person
 * frames the photo at 16:9 in the cover crop; it is cropped and re-encoded as
 * JPEG on device before upload, which also converts HEIC from the camera roll.
 */
export const useChangeEventCover = (eventId: string, hasCover: boolean) => {
  const { t } = useTranslation(["event", "common"]);
  const setCoverMutation = useSetEventCoverMutation(eventId);
  const removeCoverMutation = useRemoveEventCoverMutation(eventId);
  const [isPreparing, setIsPreparing] = useState(false);
  // The photo being framed in the cover crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const picker = usePickPhoto();
  const inFlight = useRef(false);
  const isMounted = useIsMounted();
  // A 429 says how long to wait; asking again before then only extends the wait.
  const rateLimitedUntil = useRef(0);

  const isUpdatingCover = isPreparing || setCoverMutation.isPending || removeCoverMutation.isPending;

  const showRateLimited = () => {
    const seconds = Math.max(1, Math.ceil((rateLimitedUntil.current - Date.now()) / 1000));
    Alert.alert(
      t("settings.editCover.rateLimitedTitle"),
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
      // The API's 403 also closes settings by itself, once the event says they
      // are no longer an organizer. This alert is then all that explains it. A
      // refusal from photo storage carries no code, and stays quiet.
      const lostAccess = isApiError(error) && error.status === 403 && getErrorCode(error) !== undefined;
      if (!isMounted() && !lostAccess) return;
      if (getErrorCode(error) === "RATE_LIMIT_EXCEEDED") {
        const seconds = (isApiError(error) && error.retryAfterSeconds) || 60;
        rateLimitedUntil.current = Date.now() + seconds * 1000;
        showRateLimited();
      } else if (!offerSignInAgain(error)) {
        Alert.alert(title, getErrorMessage(error, t("common:actions.tryAgain")));
      }
    }
    setIsPreparing(false);
    inFlight.current = false;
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
      Alert.alert(t("settings.editCover.updateFailed"), getErrorMessage(error, t("common:actions.tryAgain")));
    }
  };

  const upload = (photo: PickedImage, crop: CropRect) =>
    run(t("settings.editCover.updateFailed"), async () => {
      setIsPreparing(true);
      const image = await prepareCoverImage(photo, crop);
      await setCoverMutation.mutateAsync(image);
    });

  const removeCover = () =>
    run(t("settings.editCover.removeFailed"), async () => {
      await removeCoverMutation.mutateAsync();
    });

  const handleChangeCover = () => {
    if (isUpdatingCover) return;
    picker.openMenu({
      title: t("settings.editCover.menuTitle"),
      onPick: (source) => void pickFrom(source),
      remove: hasCover ? { label: t("settings.editCover.remove"), onPress: removeCover } : undefined,
    });
  };

  return {
    isUpdatingCover,
    handleChangeCover,
    coverCrop: {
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
