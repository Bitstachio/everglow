import { useLoadFailure } from "@/hooks/use-load-failure";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useEventQuery } from "../api/queries";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEditEventDescriptionForm } from "./use-edit-event-description-form";

export const useEditEventDescriptionScreen = () => {
  const { t } = useTranslation("event");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const eventQuery = useEventQuery(eventId);
  const event = eventQuery.data ?? null;
  // Start from what's saved now: another organizer may have changed it since the roll was loaded.
  const { refetch } = eventQuery;
  useEffect(() => {
    if (eventId) void refetch();
  }, [eventId, refetch]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else if (eventId) router.replace(`/events/${eventId}/settings`);
  };

  const { form, onSubmit } = useEditEventDescriptionForm({
    eventId: eventId ?? "",
    initialDescription: event?.description ?? "",
    onSuccess: goBack,
  });

  const loadFailure = useLoadFailure(eventQuery, event !== null);

  return {
    event,
    isLoading: eventQuery.isLoading || !event,
    loadFailure,
    loadFailedTitle: t("loadFailed"),
    retryingLoad: eventQuery.isFetching,
    onRetryLoad: () => void refetch(),
    form,
    onSubmit,
    onBack: goBack,
  };
};
