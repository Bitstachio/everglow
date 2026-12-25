import { useAuth } from "@/context/auth-context";
import { useUnblockMutation } from "@/features/profile/api/mutations";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { getErrorCode, getErrorMessage, isApiError } from "@/lib/api/errors";
import { savePendingInvite } from "@/lib/pending-invite";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useJoinEventMutation } from "../api/mutations";
import { useInvitePreviewQuery } from "../api/queries";
import { formatEventDay } from "../lib/event-clock";
import { firstName } from "../lib/invite";
import type { InvitePreviewState } from "../types";

/** Why an invite doesn't admit the caller (06.8–06.13): a preview state, or a link that doesn't open. */
export type JoinRefusal = Exclude<InvitePreviewState, "JOINABLE" | "ALREADY_A_MEMBER"> | "NOT_VALID";

/** Join refusals the preview describes better than the error: fetch it again and show what it says now. */
const REFUSAL_CODES: readonly string[] = [
  "ALREADY_A_MEMBER",
  "EVENT_GALLERY_CLOSED",
  "REMOVED_FROM_EVENT",
  "EVENT_SUSPENDED",
  "EVENT_UNDER_REVIEW",
  "ORGANIZER_BLOCKED_BY_CALLER",
  "EVENT_MEMBER_LIMIT_REACHED",
];

const isNotFound = (error: unknown) => isApiError(error) && error.status === 404;

/** Home: back down the stack when it's there, in this screen's place when a link opened the app. */
const backToEvents = () => router.dismissTo("/events");

/**
 * 06.4–06.13 The invite someone opens. It shows what the invite leads to
 * and joins it; someone already on the roll goes straight in (06.7), and a
 * join lands on the roll with a note saying which member they are (06.6).
 * When the invite doesn't admit them, it says why (06.8–06.13).
 *
 * Signed out, it stays sealed (06.3): the preview needs an account. The
 * invite waits through sign-in and onboarding (`lib/pending-invite.ts`), and
 * the auth context opens it again once they're in.
 */
export const useJoinInviteScreen = () => {
  const { t } = useTranslation("join");
  const params = useLocalSearchParams<{ token: string }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const { isAuthenticated, isOnboarded, isSuspended, isLoading: isSigningIn, login } = useAuth();
  const canOpen = isAuthenticated && isOnboarded && !isSuspended;
  const preview = useInvitePreviewQuery(canOpen ? token : undefined);
  const join = useJoinEventMutation();
  const unblock = useUnblockMutation();
  const { start, finish } = useOneAtATime();
  const whenInFront = useWhenInFront();
  const data = preview.data;

  // Signed in but not ready to join: finish onboarding first, with the invite
  // waiting; a suspended account can't join anything.
  const mustOnboard = isAuthenticated && !isOnboarded && !isSuspended;
  useEffect(() => {
    if (isAuthenticated && isSuspended) {
      router.replace("/account-suspended");
    } else if (mustOnboard && token) {
      savePendingInvite(token);
      // Back to the step already open under the link, with what was typed, or in this screen's place.
      router.dismissTo("/onboarding");
    }
  }, [isAuthenticated, isSuspended, mustOnboard, token]);

  const alreadyIn = data?.state === "ALREADY_A_MEMBER" ? data.eventId : null;
  useEffect(() => {
    if (!alreadyIn) return;
    whenInFront(() => router.replace({ pathname: "/events/[id]", params: { id: alreadyIn, arrival: "already" } }));
  }, [alreadyIn, whenInFront]);

  const refusal = ((): JoinRefusal | null => {
    if (isNotFound(preview.error)) return "NOT_VALID";
    if (!data || data.state === "JOINABLE" || data.state === "ALREADY_A_MEMBER") return null;
    return data.state;
  })();

  // A refusal or a preview is something to show; anything else that failed is a failed load.
  const loadFailure = useLoadFailure(preview, !isAuthenticated || refusal !== null || !!data);

  const status = ((): "sealed" | "loading" | "ready" | "refused" | "failed" => {
    if (!isAuthenticated) return "sealed";
    if (refusal) return "refused";
    if (data && !alreadyIn) return "ready";
    if (loadFailure) return "failed";
    return "loading";
  })();

  const joinNow = () => {
    if (!token) return finish();
    join.mutate(
      { invitationUrl: token },
      {
        onSuccess: (event) =>
          whenInFront(() =>
            router.replace({
              pathname: "/events/[id]",
              params: { id: event.id, arrival: "joined", place: String(event.usage.members) },
            }),
          ),
        // Joined: the event opens in this screen's place, so nothing here may join again.
        onError: (error) => {
          finish();
          // The roll changed since the invite opened: show it as it is now.
          if (isNotFound(error) || REFUSAL_CODES.includes(getErrorCode(error) ?? "")) {
            void preview.refetch();
            return;
          }
          whenInFront(() => Alert.alert(t("open.joinFailed"), getErrorMessage(error)));
        },
      },
    );
  };

  const busy = join.isPending || unblock.isPending;

  return {
    status,
    refusal,
    /** What to write on the invite, or null when the event isn't named: it's suspended. */
    invite:
      data && data.title !== null
        ? {
            title: data.title,
            startsAt: formatEventDay(data, data.date),
            pickUpBy: data.galleryClosesAt ? formatEventDay(data, data.galleryClosesAt) : t("invite.pickUpNever"),
            admits: data.accessLevel === "VIEWER" ? ("viewer" as const) : ("participant" as const),
            invitationUrl: data.invitationUrl,
          }
        : null,
    /** The organizer by first name, or null when their profile is gone. API field is still `host`. */
    organizer: data?.host?.name ? firstName(data.host.name) : null,
    memberLimit: data?.memberLimit ?? null,
    closedOn: data?.galleryClosesAt ? formatEventDay(data, data.galleryClosesAt) : null,
    loadFailure,
    retryingLoad: preview.isFetching,
    isJoining: busy,
    onJoin: () => {
      if (!busy && start()) joinNow();
    },
    // 06.13: the block is the caller's own, so lifting it is theirs too. Silent either way.
    onUnblockAndJoin: () => {
      const organizerId = data?.host?.userId;
      if (busy || !organizerId || !start()) return;
      unblock.mutate(organizerId, {
        onSuccess: joinNow,
        onError: (error) => {
          finish();
          whenInFront(() => Alert.alert(t("refused.blocked.unblockFailed"), getErrorMessage(error)));
        },
      });
    },
    isSigningIn,
    // 06.3: the invite waits while they sign in; Universal Login reports its own failures.
    onSignIn: () => {
      if (token) savePendingInvite(token);
      login().catch((error: unknown) =>
        Alert.alert(t("sealed.signInFailed"), error instanceof Error ? error.message : getErrorMessage(error)),
      );
    },
    onRetry: () => void preview.refetch(),
    onBack: () => (router.canGoBack() ? router.back() : backToEvents()),
    onBackToEvents: backToEvents,
    onScanAnother: () => router.replace("/join"),
  };
};
