import { askAgainForBlankImages } from "@/components/ui/retrying-photo";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage, isUnreachableError } from "@/lib/api/errors";
import { formatSavedAt } from "@/lib/format-date";
import { usePullRefresh } from "@/hooks/use-pull-refresh";
import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { focusManager } from "@tanstack/react-query";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { ASK_AGAIN_MS } from "../api/clock-says";
import { useEventsQuery } from "../api/queries";
import { filterHomeEvents, sortHomeEventGroups } from "../lib/home-events-filters";
import { LEAVE_MOTION, LEAVE_SETTLE_MS, takeLeftEvent, type LeftEvent } from "../lib/left-event";
import { useIsOnline } from "@/hooks/use-is-online";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { asClosed, clockSays, groupEvents } from "../lib/events";
import type { Event } from "../types";
import { useHomeEventsFilters } from "./use-home-events-filters";

const MINUTE_MS = 60 * 1000;
const NO_EVENTS: Event[] = [];

export const useEventsScreen = () => {
  const { t } = useTranslation(["home", "common"]);
  const router = useRouter();
  const { user } = useAuth();
  const filters = useHomeEventsFilters();
  const eventsQuery = useEventsQuery(user?.id);
  const {
    data: loadedEvents = NO_EVENTS,
    isLoading,
    isFetching,
    isError,
    error,
    errorUpdatedAt,
    dataUpdatedAt,
    refetch,
  } = eventsQuery;

  // A roll on its last day counts down by the minute (03.3), and its last day can
  // start while Home is open. One that closes meanwhile moves below with the
  // closed ones, by the phone's clock until the API has answered (`clockSays`).
  const [clock, setClock] = useState(() => new Date());
  // Never older than the list, which can load long after Home opened.
  const now = useMemo(() => new Date(Math.max(clock.getTime(), dataUpdatedAt)), [clock, dataUpdatedAt]);
  const anyCloses = loadedEvents.some((event) => event.galleryState !== "CLOSED" && event.galleryClosesAt !== null);
  useEffect(() => {
    if (!anyCloses) return;
    const timer = setInterval(() => setClock(new Date()), MINUTE_MS);
    return () => clearInterval(timer);
  }, [anyCloses]);
  const said = loadedEvents.map((event) => clockSays(event, dataUpdatedAt, now.getTime()));
  const events = loadedEvents.map((event, index) => (said[index] === "closed" ? asClosed(event) : event));
  // It asks at once, and then every minute, until the API agrees: only while the
  // app is in front. Nobody asked for these, so one that fails shows no alert.
  const closedByTheClock = said.includes("closed");
  const asks = said.some((clock) => clock !== "agrees");
  const quiet = useRef(false);
  const askQuietly = useCallback(async () => {
    quiet.current = true;
    const { isError: hasFailed, error: failure } = await refetch({ cancelRefetch: false });
    if (!hasFailed || isUnreachableError(failure)) quiet.current = false;
  }, [refetch]);
  useEffect(() => {
    if (closedByTheClock && focusManager.isFocused()) void askQuietly();
  }, [closedByTheClock, askQuietly]);
  useFocusEffect(
    useCallback(() => {
      if (!asks) return;
      const timer = setInterval(() => {
        if (focusManager.isFocused()) void askQuietly();
      }, ASK_AGAIN_MS);
      return () => clearInterval(timer);
    }, [asks, askQuietly]),
  );

  // No network, or an Everglow that can't be reached, keeps the last-loaded events
  // on screen, from memory or from the phone at launch. Offline the query
  // pauses rather than fails, so the network state counts on its own.
  const isOffline = !useIsOnline();
  const isUnreachable = !isOffline && isError && isUnreachableError(error);
  // With no list to show, a failed or offline load is Home's error state,
  // never "No events yet". Behind a saved list, both of the above keep the list
  // with a banner, and any other failure is unexpected, so it is an alert.
  const hasSavedList = events.length > 0;
  const loadFailure = useLoadFailure(eventsQuery, hasSavedList);
  const failed = isError && !isUnreachableError(error);
  useEffect(() => {
    if (!failed) return;
    const nobodyAsked = quiet.current;
    quiet.current = false;
    if (hasSavedList && !nobodyAsked) {
      Alert.alert(t("failedTitle"), getErrorMessage(error, t("common:actions.tryAgain")));
    }
  }, [failed, hasSavedList, error, errorUpdatedAt, t]);

  // The roll you just left keeps its card in place ("holding"), then the card
  // goes and the list closes up ("going"). That is the confirmation. Reduce
  // Motion shows Home without it straight away.
  const reduceMotion = useReduceMotion();
  const [leaving, setLeaving] = useState<{ roll: LeftEvent; phase: "holding" | "going" } | null>(null);

  // Legacy detail pages do not invalidate queries yet. Refresh when returning.
  useFocusEffect(
    useCallback(() => {
      const roll = takeLeftEvent();
      if (roll) setLeaving({ roll, phase: "holding" });
      if (user?.id) void refetch({ cancelRefetch: false });
    }, [refetch, user?.id]),
  );

  useEffect(() => {
    // Under Reduce Motion the phases still run out, but nothing shows them.
    if (!leaving) return;
    const timer =
      leaving.phase === "holding"
        ? setTimeout(() => setLeaving({ ...leaving, phase: "going" }), LEAVE_MOTION.holdMs)
        : setTimeout(() => setLeaving(null), LEAVE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  // The list has already dropped the roll you left; it stays on screen until it goes.
  const leavingEvent = leaving?.roll.event;
  const holding = leaving?.phase === "holding" && !reduceMotion;
  const shown = useMemo(() => {
    if (!leavingEvent) return events;
    const others = events.filter((event) => event.id !== leavingEvent.id);
    return holding ? [...others, leavingEvent] : others;
  }, [events, leavingEvent, holding]);

  const hasEvents = shown.length > 0;
  const groups = useMemo(() => {
    const filtered = filterHomeEvents(shown, filters.appliedFilters);
    return sortHomeEventGroups(groupEvents(filtered), filters.appliedFilters.sortDirection);
  }, [shown, filters.appliedFilters]);
  const visibleCount = groups.live.length + groups.upcoming.length + groups.closed.length;
  const filtersEmpty = hasEvents && visibleCount === 0;

  const { refreshing: isRefreshing, onRefresh } = usePullRefresh(async () => {
    if (user?.id) await refetch({ cancelRefetch: false });
    askAgainForBlankImages();
  });

  // Against the time it is read, not `now`, which only ticks while an open roll has a closing time.
  const savedAtLabel = dataUpdatedAt ? formatSavedAt(dataUpdatedAt) : null;

  return {
    groups,
    /** The roll going from the list, while it goes: its id and the strip it had. */
    leavingEventPreview: leaving && !reduceMotion ? { id: leaving.roll.event.id, photos: leaving.roll.photos } : null,
    /** Unfiltered membership — drives first-run vs filter controls. */
    hasEvents,
    /** Filtered list is empty while the caller still has events. */
    filtersEmpty,
    filters,
    isLoading,
    /** The list didn't load, offline or failed, and there is none saved to show instead. */
    loadFailure,
    retryingLoad: isFetching,
    /** Only while a pull is being answered; the list also refetches quietly on every return to Home. */
    isRefreshing,
    isOffline,
    /** The phone has a network, but Everglow doesn't answer. */
    isUnreachable,
    savedAtLabel,
    now,
    profileAvatar: { userId: user?.id ?? "", name: user?.details?.name, uri: user?.details?.avatarUrl },
    onRefresh,
    onNewEvent: () => router.navigate("/events/create"),
    onScan: () => router.navigate("/join"),
    onOpenEvent: (event: Event) => router.navigate(`/events/${event.id}`),
    onOpenCard: () => router.navigate("/account-settings"),
  };
};
