import { useAuth } from "@/context/auth-context";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorMessage } from "@/lib/api/errors";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeactivateEventMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";

/**
 * End early: what goes now and what stays, before an organizer closes it for
 * everyone. Ends in the same deactivate call and refreshes the event; the
 * event then shows it closed just now.
 */
export const useEndEarlyScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const deactivate = useDeactivateEventMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  const [error, setError] = useState<string | null>(null);

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;
  const isOrganizer = event ? memberRole(event, participants, user?.id) === "organizer" : false;
  // A suspended event's photos are hidden from everyone, and only an open event has any.
  const hidden = event?.status === "SUSPENDED";
  const hasPhotos = event !== null && !hidden && event.galleryState === "OPEN";
  const photoCount = hasPhotos ? (event?.photoCount ?? 0) : 0;
  const members = event?.usage.members ?? 0;

  // Only an organizer can end early, and only an event that hasn't closed. The
  // event closes once the cut lands, so don't send the organizer back while it does.
  const cutting = deactivate.isPending || deactivate.isSuccess;
  const cannotCut = event !== null && !cutting && (!isOrganizer || event.galleryState === "CLOSED");
  useEffect(() => {
    if (!isLoading && cannotCut) router.back();
  }, [isLoading, cannotCut, router]);

  // A failed load stays here with Try again; once the cut lands the event closes, so ignore a refetch then.
  const loadFailure = useLoadFailure(
    [eventQuery, participantsQuery],
    (event !== null && participantsQuery.data !== undefined) || cutting,
  );

  const photosLine =
    photoCount > 0 ? t("cut.bodyPhotos", { count: photoCount }) : hidden ? t("cut.bodyPhotosHidden") : null;
  const body = [t("cut.bodyLead"), photosLine, t("cut.bodyStays", { count: members })].filter(Boolean).join(" ");
  const footnote = photoCount > 0 ? t("cut.undoneSave") : t("cut.undone");
  const confirmLabel =
    photoCount > 0 ? t("cut.confirm", { count: photoCount }) : hidden ? t("cut.confirmHidden") : t("cut.confirmNone");

  const onConfirm = () => {
    if (!eventId || !start()) return;
    setError(null);
    deactivate.mutate(eventId, {
      // Back to the event, which shows it closed just now.
      onSuccess: () => whenInFront(() => router.back()),
      onError: (failure) => {
        finish();
        setError(getErrorMessage(failure, t("cut.failed")));
      },
    });
  };

  return {
    isLoading: isLoading || !event || !isOrganizer,
    loadFailure,
    loadFailedTitle: t("loadFailed"),
    retryingLoad: eventQuery.isFetching || participantsQuery.isFetching,
    onRetryLoad: () => void Promise.all([eventQuery.refetch(), participantsQuery.refetch()]),
    edge: t("cut.edge"),
    title: t("cut.title"),
    body,
    footnote,
    confirmLabel,
    cancelLabel: t("cut.cancel"),
    closeLabel: t("common:actions.close"),
    error,
    isCutting: deactivate.isPending,
    onConfirm,
    onClose: () => {
      if (!deactivate.isPending) router.back();
    },
  };
};
