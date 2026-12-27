import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useTellIfLeft } from "@/hooks/use-tell-if-left";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorMessage, isConnectionError } from "@/lib/api/errors";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeactivateEventMutation } from "../api/mutations";
import { useCantOpenEvent, useEventQuery } from "../api/queries";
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

  const eventQuery = useEventQuery(eventId);
  const deactivate = useDeactivateEventMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  const tellIfLeft = useTellIfLeft();
  const cantOpenEvent = useCantOpenEvent();
  const [error, setError] = useState<string | null>(null);

  const event = eventQuery.data ?? null;
  const isLoading = eventQuery.isLoading;
  const isOrganizer = event ? memberRole(event) === "organizer" : false;
  // A suspended event's photos are hidden from everyone and kept while it is suspended, so ending it
  // removes none yet. Only an open event has any.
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
  const loadFailure = useLoadFailure(eventQuery, event !== null || cutting);

  const photosLine =
    photoCount > 0 ? t("cut.bodyPhotos", { count: photoCount }) : hidden ? t("cut.bodyPhotosHidden") : null;
  const body = [t("cut.bodyLead"), photosLine, t("cut.bodyStays", { count: members })].filter(Boolean).join(" ");
  const footnote = photoCount > 0 ? t("cut.undoneSave") : t("cut.undone");
  const confirmLabel = photoCount > 0 ? t("cut.confirm", { count: photoCount }) : t("cut.confirmNone");

  /** For someone who swiped back while it ran. Without an answer, it may have ended. */
  const awayMessage = (failure: unknown) => {
    if (!eventId || cantOpenEvent(eventId, failure)) return null;
    const named = { title: event?.title ?? "" };
    return isConnectionError(failure)
      ? { title: t("cut.unconfirmedAway", named), body: t("cut.unconfirmedBody") }
      : { title: t("cut.failedAway", named), body: getErrorMessage(failure, t("common:actions.tryAgain")) };
  };

  const onConfirm = async () => {
    if (!eventId || !start()) return;
    setError(null);
    try {
      const ended = await tellIfLeft(deactivate.mutateAsync(eventId), awayMessage);
      // Back to the event, which shows it closed just now.
      if (ended) whenInFront(() => router.back());
    } catch (failure) {
      finish();
      setError(isConnectionError(failure) ? t("cut.unconfirmed") : getErrorMessage(failure, t("cut.failed")));
    }
  };

  return {
    isLoading: isLoading || !event || !isOrganizer,
    loadFailure,
    loadFailedTitle: t("loadFailed"),
    retryingLoad: eventQuery.isFetching,
    onRetryLoad: () => void eventQuery.refetch(),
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
