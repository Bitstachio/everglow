import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import { useBlockMutation } from "@/features/moderation/api/mutations";
import { useUnblockMutation } from "@/features/profile/api/mutations";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRemoveEventParticipantMutation, useUpdateParticipantAccessMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";
import type { AccessLevel, EventParticipantResponseDto, MemberPhotos } from "../types";

/** Organizers first, then everyone else in list order. */
export const orderParticipants = (participants: EventParticipantResponseDto[]) => [
  ...participants.filter((participant) => participant.accessLevel === "ORGANIZER"),
  ...participants.filter((participant) => participant.accessLevel !== "ORGANIZER"),
];

type PeopleSheet = "person" | "role" | "promote" | "block" | "remove";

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
  const updateAccessMutation = useUpdateParticipantAccessMutation(eventId ?? "");
  const blockMutation = useBlockMutation();
  const unblockMutation = useUnblockMutation();

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const isOrganizer = role === "organizer";
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;

  const [sheet, setSheet] = useState<PeopleSheet | null>(null);
  const [person, setPerson] = useState<EventParticipantResponseDto | null>(null);
  const [draftAccess, setDraftAccess] = useState<AccessLevel | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const afterSheetCloses = useRef<(() => void) | null>(null);

  const closeSheet = () => setSheet(null);

  useEffect(() => {
    if (!eventQuery.isError) return;
    Alert.alert(t("event:people.loadFailed"), getErrorMessage(eventQuery.error));
    router.back();
  }, [eventQuery.isError, eventQuery.errorUpdatedAt, eventQuery.error, router, t]);

  // Keep the open person in sync when the roll call refetches (role change, block).
  useEffect(() => {
    if (!person) return;
    const next = participants.find((participant) => participant.userId === person.userId);
    if (!next) {
      setPerson(null);
      setSheet(null);
      return;
    }
    setPerson(next);
  }, [participants, person?.userId]);

  const applyAccess = (accessLevel: AccessLevel) => {
    if (!person || updateAccessMutation.isPending) return;
    updateAccessMutation.mutate(
      { targetUserId: person.userId, accessLevel },
      {
        onSuccess: () => closeSheet(),
        onError: (error) => {
          Alert.alert(getErrorMessage(error));
        },
      },
    );
  };

  const memberCount = event?.usage.members ?? participants.length;
  const memberLimit = event?.limits.members ?? null;
  const canManagePerson = isOrganizer && event?.status === "ACTIVE" && !!person;

  return {
    isLoading,
    participants: orderParticipants(participants),
    currentUserId: user?.id,
    memberCount,
    memberLimit,
    showInvite: isOrganizer,
    sheet,
    person,
    draftAccess: draftAccess ?? person?.accessLevel ?? "PARTICIPANT",
    canChangeRole: canManagePerson,
    canRemovePerson: canManagePerson && person?.accessLevel !== "ORGANIZER",
    isRemoving: removeParticipantMutation.isPending,
    isChangingRole: updateAccessMutation.isPending,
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
      setDraftAccess(participant.accessLevel);
      setSheet("person");
    },
    onCloseSheet: closeSheet,
    onSheetClosed: () => {
      const next = afterSheetCloses.current;
      afterSheetCloses.current = null;
      next?.();
    },
    onSheetBack: () => {
      if (sheet === "promote") {
        setSheet("role");
        return;
      }
      if (sheet === "role" || sheet === "block" || sheet === "remove") {
        setSheet("person");
      }
    },
    onChangeRole: () => {
      if (!person) return;
      setDraftAccess(person.accessLevel);
      setSheet("role");
    },
    onSelectRole: (accessLevel: AccessLevel) => setDraftAccess(accessLevel),
    onSaveRole: () => {
      if (!person || !draftAccess || draftAccess === person.accessLevel) return;
      if (draftAccess === "ORGANIZER" && person.accessLevel !== "ORGANIZER") {
        setSheet("promote");
        return;
      }
      applyAccess(draftAccess);
    },
    onConfirmPromote: () => applyAccess("ORGANIZER"),
    onCancelPromote: () => setSheet("role"),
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
