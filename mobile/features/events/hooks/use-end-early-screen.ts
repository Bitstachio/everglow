import { useAuth } from "@/context/auth-context";
import { useMyLimitsQuery } from "@/features/profile/api/queries";
import { useIsOnline } from "@/hooks/use-is-online";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useTellIfLeft } from "@/hooks/use-tell-if-left";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorMessage, mayHaveReachedApi } from "@/lib/api/errors";
import { formatDate } from "@/lib/format-date";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeactivateEventMutation } from "../api/mutations";
import { useCantOpenEvent, useEventQuery } from "../api/queries";
import { closesSoonerIfEnded, lastDayIfEnded, memberRole } from "../lib/event-page";
import { hasEnded } from "../lib/invite-status";

/**
 * End early: what stops now and until when the photos stay, before an organizer
 * ends it for everyone. Ends in the same deactivate call and refreshes the
 * event, which then says that it ended, or closed just now without photos.
 */
export const useEndEarlyScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;

  const eventQuery = useEventQuery(eventId);
  const { user } = useAuth();
  const limitsQuery = useMyLimitsQuery();
  const isOnline = useIsOnline();
  const deactivate = useDeactivateEventMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  const tellIfLeft = useTellIfLeft();
  const cantOpenEvent = useCantOpenEvent();
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  const event = eventQuery.data ?? null;
  const isLoading = eventQuery.isLoading;
  const isOrganizer = event ? memberRole(event) === "organizer" : false;
  // A suspended event's photos are hidden from everyone and kept while it is suspended, so ending it
  // removes none yet. Only an open event has any, and it keeps them for a last day.
  const hidden = event?.status === "SUSPENDED";
  const hasPhotos = event !== null && !hidden && event.galleryState === "OPEN";
  const photoCount = hasPhotos ? (event?.photoCount ?? 0) : 0;
  const members = event?.usage.members ?? 0;

  // Only an organizer can end early, and only an event that hasn't ended or closed. It
  // has once the cut lands, so don't send the organizer back while it does.
  const cutting = deactivate.isPending || deactivate.isSuccess;
  const cannotCut = event !== null && !cutting && (!isOrganizer || event.galleryState === "CLOSED" || hasEnded(event));
  useEffect(() => {
    if (!isLoading && cannotCut) router.back();
  }, [isLoading, cannotCut, router]);

  // A failed load stays here with Try again; once the cut lands the event closes, so ignore a refetch then.
  const loadFailure = useLoadFailure(eventQuery, event !== null || cutting);

  const stays = t("cut.bodyStays", { count: members });
  // While Everglow reviews the event its photos are kept after that day, only hidden from everyone.
  const photosLine =
    photoCount > 0 &&
    event &&
    t(event.status === "UNDER_REVIEW" ? "cut.bodyPhotosKept" : "cut.bodyPhotos", {
      day: formatDate(lastDayIfEnded(event, now)),
    });
  // As the API: also while Everglow looks at it, but nobody gets a message about one that closes that day anyway.
  const tellsOthers = members > 1 && event !== null && closesSoonerIfEnded(event, now);
  const toldLine = photosLine && tellsOthers && t("cut.bodyTold");
  // Ending frees its place at once, only for whoever created it, whichever organizer ends it. Said when
  // that is the place they need, and left out while the app can't be sure.
  const limits = isOnline && limitsQuery.isSuccess && !limitsQuery.isFetching ? limitsQuery.data : null;
  const atLimit = limits !== null && limits.usage.activeEvents === limits.limits.activeEvents;
  const spotLine = atLimit && event?.creatorId === user?.id && t("cut.bodySpot");
  const body = (
    photosLine
      ? [t("cut.bodyLeadPhotos"), photosLine, toldLine, stays, spotLine]
      : [t("cut.bodyLead"), hidden && t("cut.bodyPhotosHidden"), stays, spotLine]
  )
    .filter(Boolean)
    .join(" ");

  /** For someone who swiped back while it ran. Without an answer, it may have ended. */
  const awayMessage = (failure: unknown) => {
    if (!eventId || cantOpenEvent(eventId, failure)) return null;
    const named = { title: event?.title ?? "" };
    return mayHaveReachedApi(failure)
      ? { title: t("cut.unconfirmedAway", named), body: t("cut.unconfirmedBody") }
      : { title: t("cut.failedAway", named), body: getErrorMessage(failure, t("common:actions.tryAgain")) };
  };

  const onConfirm = async () => {
    if (!eventId || !start()) return;
    setError(null);
    try {
      const ended = await tellIfLeft(deactivate.mutateAsync(eventId), awayMessage);
      // Back to the event, which shows that it ended.
      if (ended) whenInFront(() => router.back());
    } catch (failure) {
      finish();
      setError(mayHaveReachedApi(failure) ? t("cut.unconfirmed") : getErrorMessage(failure, t("cut.failed")));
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
    footnote: t("cut.undone"),
    confirmLabel: t("cut.confirm"),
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
