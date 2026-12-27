import { useAuth } from "@/context/auth-context";
import { useUnsentPhotoCount } from "@/features/events/lib/upload-queue";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { getErrorCode, isApiError, isConnectionError } from "@/lib/api/errors";
import { messageForApiErrorCode } from "@/lib/api/error-messages";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useDeleteProfileMutation } from "../api/mutations";
import { useDeletionPreviewQuery } from "../api/queries";
import { deletionAttempt } from "../lib/deletion-attempt";
import type { AccountDeletionEventOutcome, DeleteAccountPhotoPolicy } from "../types";

export type EventOutcome = AccountDeletionEventOutcome;

/**
 * 14.11 Delete account. The photos choice is required by the API and has no
 * default here: both outcomes are permanent, so the person picks one.
 *
 * What happens to each roll comes from the API, which runs the deletion's own
 * preparation and rolls it back (docs/account-deletion.md §6a): a roll you
 * organizer alone goes to its longest-standing member, one with no one else on it
 * is deleted, unless it is under review or has open reports, in which case it
 * is kept for Everglow. The answer can depend on the photos choice, so it is
 * asked again when that changes; before a choice it shows what Leave them
 * would do. A suspended account may ask too, since it may delete itself.
 *
 * Once a deletion may have started, the choice is fixed: trying again finishes
 * the first one.
 */
export const useDeleteAccountScreen = () => {
  const { t } = useTranslation("you");
  const { identity, isSuspended, logout } = useAuth();
  const [photos, setPhotos] = useState(() => deletionAttempt().choice);
  const [started, setStarted] = useState(photos !== null);
  const preview = useDeletionPreviewQuery(photos ?? "KEEP");
  const deleteProfile = useDeleteProfileMutation();
  // Stays set through the sign-out that follows, so the leader can't be
  // pressed again while Auth0 clears the session.
  const [isDeleting, setIsDeleting] = useState(false);
  const deleting = useRef(false);
  const [asking, setAsking] = useState(false);

  const eventsFailure = useLoadFailure(preview, !!preview.data);
  const rolls = (preview.data?.events ?? []).map((event) => ({
    id: event.eventId,
    title: event.title,
    fate: event.outcome,
  }));

  // The rows may still show the other choice's answer while this one's loads.
  const deletedRolls =
    preview.data && !preview.isPlaceholderData ? rolls.filter((roll) => roll.fate === "DELETED") : null;
  const [onlyDeleted] = deletedRolls ?? [];
  const askBody = [
    photos === "DELETE" ? t("delete.ask.remove") : t("delete.ask.keep"),
    deletedRolls === null
      ? t("delete.ask.eventsUnknown")
      : deletedRolls.length === 1 && onlyDeleted
        ? t("delete.ask.event", { title: onlyDeleted.title })
        : deletedRolls.length > 1
          ? t("delete.ask.events", { count: deletedRolls.length })
          : null,
    t("delete.ask.final"),
  ]
    .filter(Boolean)
    .join(" ");

  // The last screen says what happened to the photos, if that is known. Apple keeps Everglow
  // listed under the Apple ID when the token couldn't be revoked; it says there
  // where to remove it.
  const leave = (choice: DeleteAccountPhotoPolicy | null) => {
    setAsking(false);
    const params = [choice ? `photos=${choice}` : null, identity?.sub.startsWith("apple|") ? "apple=1" : null].filter(
      Boolean,
    );
    return logout(params.length > 0 ? `/account-deleted?${params.join("&")}` : "/account-deleted", "accountDeleted");
  };

  const onDelete = async () => {
    if (!photos || deleting.current) return;
    deleting.current = true;
    setIsDeleting(true);
    const attempt = deletionAttempt();
    const earlier = attempt.choice;
    attempt.choice = photos;
    try {
      await deleteProfile.mutateAsync(photos);
    } catch (error) {
      const code = getErrorCode(error);
      // The background job is finishing it; the auth context has already
      // cleared this phone and says so on the welcome.
      if (code === "ACCOUNT_DELETION_IN_PROGRESS") {
        setAsking(false);
        return;
      }
      const status = isApiError(error) ? error.status : undefined;
      // An earlier tap went through, and its answer was lost.
      if (code === "ACCOUNT_DELETED") {
        await leave(earlier);
        return;
      }
      if (status === 401) {
        // The session ended and the account may still be there. The auth context
        // signs this phone out; without a word, that could pass for a deletion.
        setAsking(false);
        Alert.alert(t("delete.unconfirmedTitle"), t("delete.unconfirmedBody"));
        return;
      }
      deleting.current = false;
      setIsDeleting(false);
      // Refused before anything was touched, so this try started nothing.
      const refused = code === "ACCOUNT_DELETION_UNAVAILABLE" || status === 429;
      if (refused) attempt.choice = earlier;
      setStarted(attempt.choice !== null);
      if (code === "ACCOUNT_DELETION_UNAVAILABLE") {
        // Its own message says nothing was deleted, which is only sure for a first try.
        Alert.alert(
          t("delete.unavailableTitle"),
          earlier ? t("delete.unavailableAgainBody") : messageForApiErrorCode(code),
        );
        return;
      }
      if (refused) {
        Alert.alert(t("delete.failedTitle"), messageForApiErrorCode(code));
        return;
      }
      // No answer, such as after a timeout: the deletion may be running, or done.
      if (isConnectionError(error)) {
        Alert.alert(t("delete.unconfirmedTitle"), t("delete.noAnswerBody"));
        return;
      }
      // The server failed, before it started or part way. Delete my account resumes it.
      Alert.alert(t("delete.failedTitle"), status !== undefined ? t("delete.failedBody") : undefined);
      return;
    }
    await leave(photos);
  };

  return {
    photos,
    unsentCount: useUnsentPhotoCount(),
    rolls,
    /** The rolls section, unless there's nothing in it to talk about. */
    showEvents: eventsFailure !== null || rolls.length > 0,
    eventsFailure,
    retryingEvents: preview.isFetching,
    isDeleting,
    /** A deletion may have started: the photos choice can't change any more. */
    choiceFixed: started,
    onChoosePhotos: (choice: DeleteAccountPhotoPolicy) => {
      if (!started) setPhotos(choice);
    },
    onRetryEvents: () => void preview.refetch(),
    /** Asks once more: nothing is sent before `ask.onConfirm`. */
    onDelete: () => {
      if (photos && !deleting.current) setAsking(true);
    },
    ask: {
      visible: asking,
      body: askBody,
      onConfirm: () => void onDelete(),
      onClose: () => {
        if (!deleting.current) setAsking(false);
      },
    },
    onBack: () =>
      router.canGoBack() ? router.back() : router.replace(isSuspended ? "/account-suspended" : "/account-settings"),
  };
};
