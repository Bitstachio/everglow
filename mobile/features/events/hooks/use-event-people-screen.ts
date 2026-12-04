import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";
import type { EventParticipantResponseDto } from "../types";

/** Organizers first, then everyone else in list order. */
export const orderParticipants = (participants: EventParticipantResponseDto[]) => [
  ...participants.filter((participant) => participant.accessLevel === "ORGANIZER"),
  ...participants.filter((participant) => participant.accessLevel !== "ORGANIZER"),
];

/** People on this event. Layout only for now — no person actions. */
export const useEventPeopleScreen = () => {
  const { t } = useTranslation("event");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const isOrganizer = role === "organizer";
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;

  useEffect(() => {
    if (!eventQuery.isError) return;
    Alert.alert(t("people.loadFailed"), getErrorMessage(eventQuery.error));
    router.back();
  }, [eventQuery.isError, eventQuery.errorUpdatedAt, eventQuery.error, router, t]);

  const memberCount = event?.usage.members ?? participants.length;
  const memberLimit = event?.limits.members ?? null;

  return {
    isLoading,
    participants: orderParticipants(participants),
    currentUserId: user?.id,
    memberCount,
    memberLimit,
    showInvite: isOrganizer,
    onBack: () => router.back(),
    onInvite: () => {
      if (eventId) router.push(`/events/${eventId}/invite`);
    },
  };
};
