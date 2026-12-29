import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorMessage, mayHaveReachedApi } from "@/lib/api/errors";
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeleteEventMutation } from "../api/mutations";
import { formatEventDay } from "../lib/event-clock";
import { closedOn, hasEnded, neverOpened } from "../lib/invite-status";
import type { EventResponseDto } from "../types";

type DeleteEventOptions = {
  /** The roll is gone: put the slip away. Home follows once it has (`leaveIfDeleted`). */
  onDeleted: () => void;
};

/**
 * What goes. The photos go within an hour of closing, so an event deleted right after that may
 * still have them. One that ended but hasn't closed can only be deleted without photos.
 */
const bodyKey = (event: EventResponseDto) => {
  if (neverOpened(event) || hasEnded(event)) return "settings.deleteEvent.bodyNoPhotos";
  return Number(event.usage.storageBytes) > 0 ? "settings.deleteEvent.bodyPhotosLeft" : "settings.deleteEvent.body";
};

/**
 * Delete a closed roll from its slip, wherever the slip is shown: roll
 * settings, or the roll's menu. A roll can be deleted only once it has closed,
 * or was ended and has no photos left (EVENT_STILL_ACTIVE before then); refusals
 * such as EVENT_HAS_OPEN_REPORTS and EVENT_UNDER_REVIEW stay in the slip. Once
 * deleted, the app goes Home without refetching the roll.
 */
export const useDeleteEvent = (event: EventResponseDto | null, { onDeleted }: DeleteEventOptions) => {
  const { t } = useTranslation("event");
  const router = useRouter();
  const mutation = useDeleteEventMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  // Once the roll is deleted its queries fail on the way out; that's not a load error.
  const deleted = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const isDeleted = useCallback(() => deleted.current, []);

  const onConfirm = () => {
    if (!event || !start()) return;
    setError(null);
    deleted.current = true;
    mutation.mutate(event.id, {
      onSuccess: onDeleted,
      onError: (failure) => {
        finish();
        deleted.current = false;
        setError(
          mayHaveReachedApi(failure)
            ? t("settings.deleteEvent.unconfirmed")
            : getErrorMessage(failure, t("settings.deleteEvent.failed")),
        );
      },
    });
  };

  return {
    /** Before the slip opens: a refusal from last time doesn't carry over. */
    reset: () => setError(null),
    /** Whether the roll has been deleted, so its queries failing is expected. */
    isDeleted,
    /** Once the slip has gone: Home, past the roll underneath, which would only fail to load now. */
    leaveIfDeleted: () => {
      if (!deleted.current) return;
      whenInFront(() => {
        router.dismissAll();
        router.replace("/events");
      });
    },
    isDeleting: mutation.isPending,
    isDeletingOrDeleted: mutation.isPending || mutation.isSuccess,
    slip: {
      edge: event
        ? hasEnded(event)
          ? t("settings.deleteEvent.edgeEnded", { count: event.usage.members })
          : t("settings.deleteEvent.edge", { date: formatEventDay(event, closedOn(event)), count: event.usage.members })
        : "",
      body: event ? t(bodyKey(event), { count: event.usage.members }) : "",
      error,
      isDeleting: mutation.isPending,
      onConfirm,
    },
  };
};
