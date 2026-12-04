import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import { useBlockMutation } from "@/features/moderation/api/mutations";
import { useUnblockMutation } from "@/features/profile/api/mutations";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRemoveEventParticipantMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";
import type { EventParticipantResponseDto, MemberPhotos } from "../types";

/** Organizers first, then everyone else in list order. */
export const orderParticipants = (participants: EventParticipantResponseDto[]) => [
  ...participants.filter((participant) => participant.accessLevel === "ORGANIZER"),
  ...participants.filter((participant) => participant.accessLevel !== "ORGANIZER"),
];

type PeopleSheet = "person" | "block" | "remove";

/** People on this event. Tap someone else to open their actions. */
export const useEventPeopleScreen = () => {
  const { t } = useTranslation(["event", "report"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const removeParticipantMutation = useRemoveEventParticipantMutation(eventId ?? "");
  const blockMutation = useBlockMutation();
  const unblockMutation = useUnblockMutation();

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const isOrganizer = role === "organizer";
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;

  const [sheet, setSheet] = useState<PeopleSheet | null>(null);
  const [person, setPerson] = useState<EventParticipantResponseDto | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const afterSheetCloses = useRef<(() => void) | null>(null);

  const closeSheet = () => setSheet(null);

  useEffect(() => {
    if (!eventQuery.isError) return;
    Alert.alert(t("event:people.loadFailed"), getErrorMessage(eventQuery.error));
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
    sheet,
    person,
    canRemovePerson: isOrganizer && event?.status === "ACTIVE" && !!person && person.accessLevel !== "ORGANIZER",
    isRemoving: removeParticipantMutation.isPending,
    blocking:
      sheet === "block" && person
        ? { name: person.name || t("event:people.unknown"), busy: blockMutation.isPending, error: blockError }
        : null,
    onBack: () => router.back(),
    onInvite: () => {
      if (eventId) router.push(`/events/${eventId}/invite`);
    },
    onOpenPerson: (participant: EventParticipantResponseDto) => {
      setPerson(participant);
      setSheet("person");
    },
    onCloseSheet: closeSheet,
    onSheetClosed: () => {
      const next = afterSheetCloses.current;
      afterSheetCloses.current = null;
      next?.();
    },
    onReportPerson: () => {
      if (!person || !eventId) return;
      const userId = person.userId;
      afterSheetCloses.current = () => {
        router.push({ pathname: "/events/[id]/report", params: { id: eventId, userId } });
      };
      closeSheet();
    },
    onBlockPerson: () => {
      if (!person) return;
      setBlockError(null);
      setSheet("block");
    },
    onUnblockPerson: () => {
      if (!person || unblockMutation.isPending) return;
      const name = person.name || t("event:people.unknown");
      unblockMutation.mutate(person.userId, {
        onSuccess: () => {
          closeSheet();
          Alert.alert(t("report:menu.unblocked", { name }));
        },
        onError: (error) => {
          closeSheet();
          Alert.alert(getErrorMessage(error));
        },
      });
    },
    onRemovePerson: () => {
      if (!person) return;
      setSheet("remove");
    },
    onConfirmBlock: () => {
      if (!person || blockMutation.isPending) return;
      const name = person.name || t("event:people.unknown");
      setBlockError(null);
      blockMutation.mutate(person.userId, {
        onSuccess: () => {
          closeSheet();
          Alert.alert(t("report:block.done", { name }));
        },
        onError: (error) => setBlockError(getErrorMessage(error, t("report:block.failed"))),
      });
    },
    onCancelBlock: () => {
      if (blockMutation.isPending) return;
      setBlockError(null);
      setSheet("person");
    },
    onConfirmRemove: (photos: MemberPhotos) => {
      if (!person) return;
      const name = person.name;
      removeParticipantMutation.mutate(
        { targetUserId: person.userId, photos },
        {
          onSuccess: () => {
            closeSheet();
            Alert.alert(t("event:result.removed", { name }));
          },
          onError: (error) => {
            closeSheet();
            Alert.alert(getErrorMessage(error));
          },
        },
      );
    },
    onBackToPerson: () => setSheet("person"),
  };
};
