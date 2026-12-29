import { useAuth } from "@/context/auth-context";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorMessage, mayHaveReachedApi } from "@/lib/api/errors";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Share } from "react-native";
import { useIsResettingInvite } from "../api/invite-resets";
import { useRegenerateInviteMutation } from "../api/mutations";
import { useEventQuery, useListedEvent } from "../api/queries";
import { useIsRefused } from "../api/refusals";
import { formatEventDay } from "../lib/event-clock";
import {
  isFullOfPeople,
  closedOn,
  ENVELOPE_KINDS,
  inviteAccessLevel,
  inviteState,
  inviteUrl,
  neverOpened,
  saysPhotosAreRemoved,
  type InviteKind,
} from "../lib/invite-status";

/**
 * 05.1–05.7 The organizer's invites: one admits people who add photos, the other
 * people who only look. Each is shared or reset on its own while the
 * roll is open; a closed or on-hold roll shows why no one new can come in.
 */
export const useInviteScreen = () => {
  const { t } = useTranslation(["invite", "common"]);
  const router = useRouter();
  const { id, ready } = useLocalSearchParams<{ id: string; ready?: string }>();
  const eventId = Array.isArray(id) ? id[0] : id;
  // Opened straight after creating an event: closing goes on to the event, not back to the form.
  const justCreated = ready === "1";
  const { user } = useAuth();

  const eventQuery = useEventQuery(eventId);
  const regenerate = useRegenerateInviteMutation(eventId ?? "");
  const share = useOneAtATime();
  const resetting = useOneAtATime();
  const [kind, setKind] = useState<InviteKind>("participant");
  const [resetVisible, setResetVisible] = useState(false);
  // Which invite the reset slip will reset: the one on the table unless the organizer picks the other.
  const [resetKind, setResetKind] = useState<InviteKind>("participant");
  // The link of an invite whose reset got no answer. It is held back until the event has answered.
  const [unconfirmedUrl, setUnconfirmedUrl] = useState<string | null>(null);

  // The event as Home listed it has its invites too, so the code shows at once, and with no network.
  const listedEvent = useListedEvent(eventId);
  // Not theirs any more (403) or gone (404): no copy stands in, the one loaded before included.
  const refused = useIsRefused("event", eventId);
  const event = refused ? null : (eventQuery.data ?? listedEvent);
  const isLoading = !event;
  const loadFailure = useLoadFailure(eventQuery, !!event);

  // Only organizers hold the invites; the API lists invites for no one else.
  const isOrganizer = event?.accessLevel === "ORGANIZER";
  const notOrganizer = event !== null && !isOrganizer;
  useEffect(() => {
    if (notOrganizer && eventId) router.replace(`/events/${eventId}`);
  }, [notOrganizer, eventId, router]);

  const state = event ? inviteState(event) : "open";
  const isOpen = state === "open";
  // Shut, the participant invite stays on the table without its code (05.6–05.7).
  const shown: InviteKind = isOpen ? kind : "participant";

  const pickUpBy = () => {
    // Its end came before its start, so only the start is written.
    if (!event || neverOpened(event)) return undefined;
    if (state === "closed") return formatEventDay(event, closedOn(event));
    return event.galleryClosesAt ? formatEventDay(event, event.galleryClosesAt) : t("pickUp.never");
  };

  const invite =
    event && isOrganizer
      ? {
          title: event.title,
          from: user?.details?.name,
          startsAt: formatEventDay(event, event.date),
          pickUpBy: pickUpBy(),
          admits: shown,
          accessibilityLabel: t(`label.${shown}`, { title: event.title }),
        }
      : null;

  // Whatever loads meanwhile, the old code isn't shown until the reset is over.
  const isResetting = useIsResettingInvite(eventId ?? "", inviteAccessLevel(kind));
  const invitationUrl = event && isOpen && !isResetting ? inviteUrl(event, kind) : null;

  const shut =
    event && state !== "open"
      ? {
          state,
          stamp: t(`${state}.stamp`),
          stampLine: t(`${state}.stampLine`),
          body: neverOpened(event)
            ? ("closed.bodyNeverOpened" as const)
            : state === "closed" && !saysPhotosAreRemoved(event)
              ? ("closed.bodyPhotosKept" as const)
              : (`${state}.body` as const),
          date: state === "closed" || state === "ended" ? formatEventDay(event, closedOn(event)) : undefined,
        }
      : null;

  const onShare = async () => {
    if (!event || !invitationUrl || !share.start()) return;
    try {
      await Share.share({ message: t("share.message", { title: event.title, url: invitationUrl }) });
    } catch (error) {
      Alert.alert(t("share.failedTitle"), getErrorMessage(error));
    } finally {
      share.finish();
    }
  };

  const onConfirmReset = async () => {
    if (!resetting.start()) return;
    const oldUrl = event && inviteUrl(event, resetKind);
    setUnconfirmedUrl(null);
    try {
      await regenerate.mutateAsync(inviteAccessLevel(resetKind));
      setResetVisible(false);
      // Show the invite that was reset, with its new code.
      setKind(resetKind);
    } catch (error) {
      setResetVisible(false);
      if (!mayHaveReachedApi(error)) {
        Alert.alert(t("reset.failedTitle"), getErrorMessage(error));
        return;
      }
      setKind(resetKind);
      setUnconfirmedUrl(oldUrl);
      Alert.alert(t("reset.unconfirmed"), t("reset.unconfirmedBody"));
    } finally {
      resetting.finish();
    }
  };

  return {
    invite,
    invitationUrl,
    justCreated,
    /** Said beside Share: the invite works, but lets no one in for now. */
    full: event && isFullOfPeople(event) ? t("full", { count: event.usage.members }) : null,
    state,
    shut,
    /** The invite may have been reset, so its code waits for the event's answer. An open event always has both. */
    heldBack: isOpen && isOrganizer && !invitationUrl && !isResetting,
    /** The event answered after all: the reset never happened. */
    notReset: invitationUrl !== null && invitationUrl === unconfirmedUrl,
    kind,
    isLoading,
    loadFailure,
    retryingLoad: eventQuery.isFetching,
    reset: {
      visible: resetVisible,
      choice: resetKind,
      choices: ENVELOPE_KINDS.map((key) => ({
        key,
        title: t(`common:roles.${key}`),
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
    onRetry: () => void eventQuery.refetch(),
    onClose: () => {
      if (justCreated && eventId) router.replace(`/events/${eventId}`);
      else if (router.canGoBack()) router.back();
      else if (eventId) router.replace(`/events/${eventId}`);
    },
  };
};
