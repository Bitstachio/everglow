import { useNotice } from "@/hooks/use-notice";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage, isApiError, mayHaveReachedApi } from "@/lib/api/errors";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useBlockMutation } from "@/features/moderation/api/mutations";
import { useUnblock } from "@/features/profile/hooks/use-unblock";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useRemoveEventParticipantMutation, useUpdateParticipantAccessMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { useIsRefused } from "../api/refusals";
import { memberRole, photosGone } from "../lib/event-page";
import { knownPhotoCount } from "../lib/leave-event";
import { hasEnded, inviteState, isFullOfPeople } from "../lib/invite-status";
import { useRemovedPeople } from "./use-removed-people";
import type { AccessLevel, EventParticipantResponseDto, MemberPhotos } from "../types";

/** Organizers first, then everyone else in list order. */
export const orderParticipants = (participants: EventParticipantResponseDto[]) => [
  ...participants.filter((participant) => participant.accessLevel === "ORGANIZER"),
  ...participants.filter((participant) => participant.accessLevel !== "ORGANIZER"),
];

type PeopleSheet = "person" | "role" | "block" | "remove";

/** People on this event. Tap someone else to open their actions. */
export const useEventPeopleScreen = () => {
  const { t } = useTranslation(["event", "report"]);
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();
  const { notice, showNotice } = useNotice();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const removeParticipantMutation = useRemoveEventParticipantMutation(eventId ?? "");
  const updateAccessMutation = useUpdateParticipantAccessMutation(eventId ?? "");
  const blockMutation = useBlockMutation();
  const unblock = useUnblock();
  const roleSave = useOneAtATime();
  const blocking = useOneAtATime();
  const removing = useOneAtATime();

  const event = eventQuery.data ?? null;
  const participants = participantsQuery.data ?? [];
  const role = event ? memberRole(event) : "viewer";
  // The event answers 403 or 404 once they're off it. The last copy stays on screen, without its organizer's actions.
  const revoked = useIsRefused("event", eventId);
  const isOrganizer = role === "organizer" && !revoked;
  const { removedPeople, onLetBackIn } = useRemovedPeople({ event, isOrganizer, showNotice });
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;

  const [sheet, setSheet] = useState<PeopleSheet | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [draftAccess, setDraftAccess] = useState<AccessLevel | null>(null);
  const [removePhotos, setRemovePhotos] = useState<MemberPhotos>("KEEP");
  const [blockError, setBlockError] = useState<string | null>(null);
  const afterSheetCloses = useRef<(() => void) | null>(null);

  // Live row from the roll call — stays current after role/block refetches; gone if they left.
  const person =
    selectedUserId === null
      ? null
      : (participants.find((participant) => participant.userId === selectedUserId) ?? null);
  const openSheet = person ? sheet : null;

  const closeSheet = () => setSheet(null);

  // The member list is what this screen shows, so a failed list is a failed load too.
  const loadFailure = useLoadFailure(
    [eventQuery, participantsQuery],
    event !== null && participantsQuery.data !== undefined,
  );

  /** Without an answer it may have worked: the list is loaded again, and says. */
  const sayFailed = (error: unknown, unconfirmed: string) => {
    if (mayHaveReachedApi(error)) Alert.alert(unconfirmed, t("event:people.unconfirmedBody"));
    else Alert.alert(getErrorMessage(error));
  };

  const applyAccess = (accessLevel: AccessLevel) => {
    if (!person || !roleSave.start()) return;
    updateAccessMutation.mutate(
      { targetUserId: person.userId, accessLevel },
      {
        onSuccess: () => closeSheet(),
        onError: (error) => {
          // Not theirs to change any more, so trying again can't work; or it may have changed, and the list says.
          if (mayHaveReachedApi(error) || (isApiError(error) && error.status === 403)) closeSheet();
          sayFailed(error, t("event:role.unconfirmed"));
        },
        onSettled: roleSave.finish,
      },
    );
  };

  const memberCount = event?.usage.members ?? participants.length;
  const memberLimit = event?.limits.members ?? null;
  const canManagePerson = isOrganizer && event?.status === "ACTIVE" && !!person;

  return {
    isLoading,
    loadFailure,
    retryingLoad: eventQuery.isFetching || participantsQuery.isFetching,
    onRetryLoad: () => void Promise.all([eventQuery.refetch(), participantsQuery.refetch()]),
    participants: orderParticipants(participants),
    currentUserId: user?.id,
    removedPeople,
    onLetBackIn,
    joining: event ? inviteState(event) : undefined,
    memberCount,
    memberLimit,
    showInvite: isOrganizer && !(event && (event.galleryState === "CLOSED" || hasEnded(event))),
    /** Inviting lets no one in for now. The count beside it says how many are in. */
    showFull: isOrganizer && event !== null && inviteState(event) === "open" && isFullOfPeople(event),
    sheet: openSheet,
    person,
    personPhotoCount: knownPhotoCount(participantsQuery, person?.userId),
    // An organizer still sees the photos of someone they blocked.
    showsPhotoCount: !(event && photosGone(event)) && (role === "organizer" || !person?.isBlockedByCaller),
    draftAccess: draftAccess ?? person?.accessLevel ?? "PARTICIPANT",
    canChangeRole: canManagePerson,
    canRemovePerson: canManagePerson && person?.accessLevel !== "ORGANIZER",
    isRemoving: removeParticipantMutation.isPending,
    isChangingRole: updateAccessMutation.isPending,
    blocking:
      openSheet === "block" && person
        ? {
            name: person.name || t("event:people.unknown"),
            youOrganize: isOrganizer,
            theyOrganize: person.accessLevel === "ORGANIZER",
            photosGone: event !== null && photosGone(event),
            busy: blockMutation.isPending,
            error: blockError,
          }
        : null,
    notice,
    onBack: () => router.back(),
    onInvite: () => {
      if (eventId) router.navigate(`/events/${eventId}/invite`);
    },
    onOpenPerson: (participant: EventParticipantResponseDto) => {
      setSelectedUserId(participant.userId);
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
    // The Organizer option carries its warning, so Save confirms a promotion too.
    onSaveRole: () => {
      if (!person || !draftAccess || draftAccess === person.accessLevel) return;
      applyAccess(draftAccess);
    },
    onReportPerson: () => {
      if (!person || !eventId) return;
      const userId = person.userId;
      afterSheetCloses.current = () => {
        router.navigate({ pathname: "/events/[id]/report", params: { id: eventId, userId } });
      };
      closeSheet();
    },
    onBlockPerson: () => {
      if (!person) return;
      setBlockError(null);
      setSheet("block");
    },
    onUnblockPerson: async () => {
      if (!person) return;
      const name = person.name || t("event:people.unknown");
      // The menu closes first, so someone else can be unblocked before the answer.
      closeSheet();
      if (await unblock(person.userId)) showNotice(t("report:menu.unblocked", { name }));
    },
    onRemovePerson: () => {
      if (!person) return;
      setRemovePhotos("KEEP");
      setSheet("remove");
    },
    onConfirmBlock: () => {
      if (!person || !blocking.start()) return;
      const name = person.name || t("event:people.unknown");
      setBlockError(null);
      blockMutation.mutate(person.userId, {
        onSuccess: () => {
          closeSheet();
          showNotice(t("report:block.done", { name }));
        },
        onError: (error) => setBlockError(getErrorMessage(error, t("report:block.failed"))),
        onSettled: blocking.finish,
      });
    },
    onCancelBlock: () => {
      if (blockMutation.isPending) return;
      setBlockError(null);
      closeSheet();
    },
    removePhotos,
    onPickRemovePhotos: setRemovePhotos,
    onConfirmRemove: (photos: MemberPhotos) => {
      if (!person || !removing.start()) return;
      const name = person.name;
      removeParticipantMutation.mutate(
        { targetUserId: person.userId, photos },
        {
          onSuccess: () => {
            closeSheet();
            showNotice(t("event:result.removed", { name }));
          },
          onError: (error) => {
            closeSheet();
            sayFailed(error, t("event:remove.unconfirmed", { name: name || t("event:people.unknown") }));
          },
          onSettled: removing.finish,
        },
      );
    },
    onCancelRemove: () => {
      if (removeParticipantMutation.isPending) return;
      closeSheet();
    },
  };
};
