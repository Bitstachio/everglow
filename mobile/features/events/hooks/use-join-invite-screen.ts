import { LAUNCH_LIMIT_MS, useHoldLaunch } from "@/components/launch-screen";
import { useAuth } from "@/context/auth-context";
import { useUnblockMutation } from "@/features/profile/api/mutations";
import { useAfter } from "@/hooks/use-after";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { formatDate } from "@/lib/format-date";
import { getErrorCode, getErrorMessage, isApiError, mayHaveReachedApi } from "@/lib/api/errors";
import { savePendingInvite } from "@/lib/pending-invite";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useJoinEventMutation } from "../api/mutations";
import { useInvitePreviewQuery, usePublicInviteQuery } from "../api/queries";
import { formatEventDay } from "../lib/event-clock";
import { firstName } from "../lib/invite";
import { neverOpened } from "../lib/invite-status";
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

/** Most invites load sooner than this. A slower one shows that it is loading, and a way back. */
export const SLOW_AFTER_MS = 800;

/** The way in they chose last. The app opens the invite in a new screen after sign-in, which can't know it. */
let cameInBy: "create" | "signIn" = "create";

const isNotFound = (error: unknown) => isApiError(error) && error.status === 404;

/** Home: back down the stack when it's there, in this screen's place when a link opened the app. */
const backToEvents = () => router.dismissTo("/events");

/**
 * 06.4–06.13 The invite someone opens. It shows what the invite leads to
 * and joins it; someone already on the roll goes straight in (06.7), and a
 * join lands on the roll with a note saying they are in (06.6).
 * When the invite doesn't admit them, it says why (06.8–06.13).
 *
 * Signed out, it shows what the invite says to anyone: the event's name, host
 * and day, or that it doesn't work. When that takes long or can't load, it's
 * sealed (06.3), so signing in never has to wait. The invite waits through sign-in and onboarding
 * (`lib/pending-invite.ts`), and the auth context opens it again once they're in.
 */
export const useJoinInviteScreen = () => {
  const { t } = useTranslation("join");
  const params = useLocalSearchParams<{ token: string }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const { isAuthenticated, isOnboarded, isSuspended, isLoading: isAuthLoading, login, signup } = useAuth();
  const canOpen = isAuthenticated && isOnboarded && !isSuspended;
  const preview = useInvitePreviewQuery(canOpen ? token : undefined);
  const publicQuery = usePublicInviteQuery(token, !isAuthenticated);
  const publicInvite = publicQuery.data;
  const join = useJoinEventMutation();
  const unblock = useUnblockMutation();
  const { start, finish } = useOneAtATime();
  // Both ways in share the account's loading state; the spinner belongs on the one that was tapped.
  const [tapped, setTapped] = useState<"create" | "signIn" | null>(null);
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

  // An invite that doesn't open is asked for again when the connection returns. Until that answers, it still doesn't.
  const answer = isAuthenticated ? preview : publicQuery;
  const [notValid, setNotValid] = useState(false);
  if (answer.data || answer.isError) {
    const doesNotOpen = isNotFound(answer.error);
    if (doesNotOpen !== notValid) setNotValid(doesNotOpen);
  }

  // Signed out, the first answer is waited for, as long as a launch may take. The envelope then stays until there is one.
  const asksPublic = publicQuery.isPending && publicQuery.fetchStatus === "fetching" && publicQuery.failureCount === 0;
  const [sealed, setSealed] = useState(false);
  if (!isAuthenticated && !asksPublic && !sealed) setSealed(true);
  useEffect(() => {
    const timer = setTimeout(() => setSealed(true), LAUNCH_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // They signed in from this invite: it was asked for while they were signed out.
  const cameFromPaper = publicQuery.isFetched || publicQuery.fetchStatus !== "idle";
  // From a failed load on, the page is the dark one, also while they try again.
  const [hasFailed, setHasFailed] = useState(false);

  const refusal = ((): JoinRefusal | null => {
    if (notValid) return "NOT_VALID";
    if (!isAuthenticated) return publicInvite?.galleryState === "CLOSED" ? "EVENT_GALLERY_CLOSED" : null;
    if (!data || data.state === "JOINABLE" || data.state === "ALREADY_A_MEMBER") return null;
    return data.state;
  })();

  // A refusal or a preview is something to show; anything else that failed is a failed load.
  const loadFailure = useLoadFailure(preview, !isAuthenticated || refusal !== null || !!data);
  const failedNow = isAuthenticated && (hasFailed || loadFailure !== null);
  if (failedNow !== hasFailed) setHasFailed(failedNow);

  const status = ((): "signedOut" | "loading" | "ready" | "refused" | "failed" => {
    if (refusal) return "refused";
    if (!isAuthenticated) return sealed ? "signedOut" : "loading";
    if (data && !alreadyIn) return "ready";
    if (loadFailure) return "failed";
    // What they were looking at stays until their own answer is there.
    if (cameFromPaper && !hasFailed) return "signedOut";
    // Also when they are already in: the event opens in this screen's place, and they never see the invite.
    return "loading";
  })();
  // Opened by a link, the launch screen stays until it's known what to show.
  useHoldLaunch(status === "loading");
  // Signed in, on the paper they came from, and still no answer.
  const isPaperSlow = useAfter(SLOW_AFTER_MS, status === "signedOut" && isAuthenticated);

  const joinNow = () => {
    if (!token) return finish();
    join.mutate(
      { invitationUrl: token },
      {
        onSuccess: (event) =>
          whenInFront(() =>
            router.replace({
              pathname: "/events/[id]",
              params: { id: event.id, arrival: "joined" },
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
          whenInFront(() =>
            mayHaveReachedApi(error)
              ? Alert.alert(t("open.joinUnconfirmed"), t("open.joinUnconfirmedBody"))
              : Alert.alert(t("open.joinFailed"), getErrorMessage(error)),
          );
        },
      },
    );
  };

  // The invite waits while they sign in or sign up; Universal Login reports its own failures.
  const enter = (way: "create" | "signIn", open: () => Promise<void>) => async () => {
    if (!start()) return;
    if (token) savePendingInvite(token);
    setTapped(way);
    cameInBy = way;
    try {
      await open();
    } catch (error) {
      Alert.alert(t("sealed.signInFailed"), error instanceof Error ? error.message : getErrorMessage(error));
    } finally {
      finish();
      setTapped(null);
    }
  };

  const busy = join.isPending || unblock.isPending;

  return {
    status,
    refusal,
    isSignedOut: !isAuthenticated,
    /** What to write on a signed-out guest's invite, or null while it's sealed. Their own answer replaces it whole. */
    publicInvite:
      publicInvite && (!isAuthenticated || status === "signedOut")
        ? {
            title: publicInvite.title,
            from: publicInvite.hostName ?? undefined,
            startsAt: formatDate(publicInvite.date),
          }
        : null,
    /** What to write on the invite, or null when the event isn't named: it's suspended. */
    invite:
      data && data.title !== null
        ? {
            title: data.title,
            from: data.host?.name ?? undefined,
            startsAt: formatEventDay(data, data.date),
            pickUpBy: data.galleryClosesAt ? formatEventDay(data, data.galleryClosesAt) : t("invite.pickUpNever"),
            admits: data.accessLevel === "VIEWER" ? ("viewer" as const) : ("participant" as const),
            invitationUrl: data.invitationUrl,
          }
        : null,
    /** The organizer by first name, or null when their profile is gone. API field is still `host`. */
    organizer: data?.host?.name ? firstName(data.host.name) : null,
    memberLimit: data?.memberLimit ?? null,
    neverOpened: data ? neverOpened(data) : false,
    // One that was ended keeps its photos for a last day, so its closing can still be ahead.
    closedOn:
      data?.galleryClosesAt && new Date(data.galleryClosesAt) <= new Date()
        ? formatEventDay(data, data.galleryClosesAt)
        : null,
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
    isAuthLoading,
    isPaperSlow,
    isCreating: (isAuthLoading && tapped !== "signIn") || (isPaperSlow && cameInBy === "create"),
    isSigningIn: (isAuthLoading && tapped === "signIn") || (isPaperSlow && cameInBy === "signIn"),
    onCreateAccount: enter("create", signup),
    onSignIn: enter("signIn", login),
    onRetry: () => void preview.refetch(),
    onBack: () => {
      if (router.canGoBack()) router.back();
      else if (isAuthenticated) backToEvents();
      else router.replace("/login");
    },
    onBackToEvents: backToEvents,
    onScanAnother: () => router.replace("/join"),
  };
};
