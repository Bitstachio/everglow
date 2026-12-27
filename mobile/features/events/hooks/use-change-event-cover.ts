import { useIsMounted } from "@/hooks/use-is-mounted";
import { onAccountCleared } from "@/lib/account-cleared";
import { usePickPhoto, type PhotoSource } from "@/hooks/use-pick-photo";
import { getErrorCode, getErrorMessage, isApiError, isConnectionError } from "@/lib/api/errors";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useEventCoverChange, useRemoveEventCoverMutation, useSetEventCoverMutation } from "../api/mutations";
import { useLeftHomesList } from "../api/queries";

/** The API's refusals of someone who can't open the event any more, or whose session is over. */
const NO_ACCESS_CODES = new Set([
  "FORBIDDEN",
  "NOT_FOUND",
  "UNAUTHORIZED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_DELETION_IN_PROGRESS",
  "ACCOUNT_DELETED",
]);

/**
 * Set, change or remove an event's cover from event settings. The person
 * frames the photo at 16:9 in the cover crop; it is cropped and re-encoded as
 * JPEG on device before upload, which also converts HEIC from the camera roll.
 */
export const useChangeEventCover = (eventId: string, title: string, hasCover: boolean) => {
  const { t } = useTranslation(["event", "common"]);
  const setCoverMutation = useSetEventCoverMutation(eventId);
  const removeCoverMutation = useRemoveEventCoverMutation(eventId);
  const busy = useEventCoverChange(eventId);
  const leftHomesList = useLeftHomesList(eventId);
  // The photo being framed in the cover crop.
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const picker = usePickPhoto();
  const inFlight = useRef(false);
  const isMounted = useIsMounted();
  // A 429 says how long to wait; asking again before then only extends the wait.
  const rateLimitedUntil = useRef(0);

  const showRateLimited = () => {
    const seconds = Math.max(1, Math.ceil((rateLimitedUntil.current - Date.now()) / 1000));
    Alert.alert(
      t("settings.editCover.rateLimitedTitle"),
      seconds < 60
        ? t("common:tryAgainIn.seconds", { count: seconds })
        : t("common:tryAgainIn.minutes", { count: Math.ceil(seconds / 60) }),
    );
  };

  /** Without an answer the change may have been made, so it isn't said to have failed. */
  const showFailure = (kind: "update" | "remove", error: unknown, away: "" | "Away") => {
    if (isConnectionError(error)) {
      Alert.alert(
        t(`settings.editCover.${kind}Unconfirmed${away}`, { title }),
        t("settings.editCover.unconfirmedBody"),
      );
      return;
    }
    Alert.alert(
      t(`settings.editCover.${kind}Failed${away}`, { title }),
      getErrorMessage(error, t("common:actions.tryAgain")),
    );
  };

  const run = async (kind: "update" | "remove", action: () => Promise<void>) => {
    if (inFlight.current) return;
    if (Date.now() < rateLimitedUntil.current) {
      showRateLimited();
      return;
    }
    inFlight.current = true;
    let signedOut = false;
    const stopListening = onAccountCleared(() => {
      signedOut = true;
    });

    try {
      await action();
      stopListening();
    } catch (error) {
      stopListening();
      if (signedOut) return;
      if (!isMounted()) {
        // It follows them out of settings, with the event's name: nothing else would
        // tell them that the cover they left it with isn't there.
        if (NO_ACCESS_CODES.has(getErrorCode(error) ?? "") || leftHomesList()) return;
        showFailure(kind, error, "Away");
        return;
      }
      if (getErrorCode(error) === "RATE_LIMIT_EXCEEDED") {
        const seconds = (isApiError(error) && error.retryAfterSeconds) || 60;
        rateLimitedUntil.current = Date.now() + seconds * 1000;
        showRateLimited();
      } else {
        showFailure(kind, error, "");
      }
    }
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
    run("update", async () => {
      await setCoverMutation.mutateAsync({ photo, crop });
    });

  const removeCover = () =>
    run("remove", async () => {
      await removeCoverMutation.mutateAsync();
    });

  const handleChangeCover = () => {
    if (busy) return;
    picker.openMenu({
      title: t("settings.editCover.menuTitle"),
      onPick: (source) => void pickFrom(source),
      remove: hasCover ? { label: t("settings.editCover.remove"), onPress: removeCover } : undefined,
    });
  };

  return {
    busy,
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
