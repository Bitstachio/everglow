import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import { formatDate } from "@/lib/format-date";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Share } from "react-native";
import { useRegenerateInviteMutation } from "../api/mutations";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import {
  closedOn,
  ENVELOPE_KINDS,
  inviteAccessLevel,
  inviteState,
  inviteUrl,
  type InviteKind,
} from "../lib/invite-status";

/**
 * 05.1–05.7 The organizer's invites: one admits people who add photos, the other
 * people who only look. Each is shared or reset on its own while the
 * roll is open; a closed or on-hold roll shows why no one new can come in.
 */
export const useInviteScreen = () => {
  const { t } = useTranslation("invite");
  const router = useRouter();
  const { id, ready } = useLocalSearchParams<{ id: string; ready?: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  // Opened straight after loading a new roll (04.5): stamped Ready, and closing goes on to the roll.
  const justLoaded = ready === "1";
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const participantsQuery = useEventParticipantsQuery(eventId);
  const regenerate = useRegenerateInviteMutation(eventId ?? "");
  const [kind, setKind] = useState<InviteKind>("participant");
  const [resetVisible, setResetVisible] = useState(false);
  // Which invite the reset slip will reset: the one on the table unless the organizer picks the other.
  const [resetKind, setResetKind] = useState<InviteKind>("participant");

  const event = eventQuery.data;
  const isLoading = eventQuery.isLoading || participantsQuery.isLoading;
  const isError = eventQuery.isError || participantsQuery.isError;

  // Only organizers hold the invites; the API lists invites for no one else.
  const role = participantsQuery.data?.find((participant) => participant.userId === user?.id)?.accessLevel;
  const isOrganizer = role === "ORGANIZER";
  const notOrganizer = participantsQuery.isSuccess && !isOrganizer;
  useEffect(() => {
    if (notOrganizer && eventId) router.replace(`/events/${eventId}`);
  }, [notOrganizer, eventId, router]);

  const state = event ? inviteState(event) : "open";
  const isOpen = state === "open";
  // Shut, the participant invite stays on the table without its code (05.6–05.7).
  const shown: InviteKind = isOpen ? kind : "participant";

  const pickUpBy = () => {
    if (!event) return undefined;
    if (state === "closed") return formatDate(closedOn(event));
    return event.galleryClosesAt ? formatDate(event.galleryClosesAt) : t("pickUp.never");
  };

  const invite =
    event && isOrganizer
      ? {
          title: event.title,
          from: user?.details?.name,
          startsAt: formatDate(event.date),
          pickUpBy: pickUpBy(),
          admits: shown,
          accessibilityLabel: t(`label.${shown}`, { title: event.title }),
        }
      : null;

  const invitationUrl = event && isOpen ? inviteUrl(event, kind) : null;

  const shut =
    event && state !== "open"
      ? {
          state,
          stamp: t(`${state}.stamp`),
          stampLine: t(`${state}.stampLine`),
          date: state === "closed" ? formatDate(closedOn(event)) : undefined,
        }
      : null;

  const onShare = async () => {
    if (!event || !invitationUrl) return;
    try {
      await Share.share({ message: t("share.message", { title: event.title, url: invitationUrl }) });
    } catch (error) {
      Alert.alert(t("share.failedTitle"), getErrorMessage(error));
    }
  };

  const onConfirmReset = async () => {
    try {
      await regenerate.mutateAsync(inviteAccessLevel(resetKind));
      setResetVisible(false);
      // Show the invite that was reset, with its new code.
      setKind(resetKind);
    } catch (error) {
      setResetVisible(false);
      Alert.alert(t("reset.failedTitle"), getErrorMessage(error));
    }
  };

  return {
    edge: event ? t("edge", { title: event.title }) : null,
    invite,
    readyStamp: justLoaded && state === "open" ? t("ready") : null,
    // Straight after creating an event the organizer is sent on to it; opened later, the X goes back.
    goToEvent: justLoaded && eventId ? t("goToEvent") : null,
    invitationUrl,
    state,
    shut,
    kind,
    isLoading,
    isError,
    reset: {
      visible: resetVisible,
      choice: resetKind,
      choices: ENVELOPE_KINDS.map((key) => ({
        key,
        title: t(`reset.choice.${key}.title`),
        description: t(`reset.choice.${key}.description`),
      })),
      body: t("reset.body", { count: event?.usage.members ?? 0 }),
      isResetting: regenerate.isPending,
    },
    onSelectKind: setKind,
    onShare,
    onReset: () => {
      setResetKind(kind);
      setResetVisible(true);
    },
    onSelectResetKind: setResetKind,
    onCloseReset: () => {
      if (!regenerate.isPending) setResetVisible(false);
    },
    onConfirmReset,
    onRetry: () => {
      void eventQuery.refetch();
      void participantsQuery.refetch();
    },
    onGoToEvent: () => {
      if (eventId) router.replace(`/events/${eventId}`);
    },
    onClose: () => {
      if (justLoaded && eventId) router.replace(`/events/${eventId}`);
      else if (router.canGoBack()) router.back();
      else if (eventId) router.replace(`/events/${eventId}`);
    },
  };
};
