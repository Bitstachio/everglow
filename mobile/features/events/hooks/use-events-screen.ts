import { useAuth } from "@/context/auth-context";
import { getErrorMessage, isConnectionError } from "@/lib/api/errors";
import { formatSavedAt } from "@/lib/format-date";
import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useEventsQuery } from "../api/queries";
import { filterHomeEvents, sortHomeEventGroups } from "../lib/home-events-filters";
import { LEAVE_MOTION, LEAVE_SETTLE_MS, takeLeftEvent, type LeftEvent } from "../lib/left-event";
import { useIsOnline } from "@/hooks/use-is-online";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { groupEvents, hasClosed, isLastDay } from "../lib/events";
import type { Event } from "../types";
import { useHomeEventsFilters } from "./use-home-events-filters";

const MINUTE_MS = 60 * 1000;
// Home shows Filter once the list has more events than this.
const FILTER_MIN_EVENTS = 8;

export const useEventsScreen = () => {
  const { t } = useTranslation(["home", "common"]);
  const router = useRouter();
  const { user } = useAuth();
  const filters = useHomeEventsFilters();
  const eventsQuery = useEventsQuery(user?.id);
  const {
    data: events = [],
    isLoading,
    isFetching,
    isRefetching,
    isError,
    error,
    errorUpdatedAt,
    dataUpdatedAt,
    refetch,
  } = eventsQuery;

  // No network, or a connection error, keeps the last-loaded events on screen,
  // from memory or from the phone after an offline launch. Offline the query
  // pauses rather than fails, so the network state counts on its own.
  const isOnline = useIsOnline();
  const isOffline = !isOnline || (isError && isConnectionError(error));
  // With no list to show, a failed or offline load is Home's error state,
  // never "No events yet". Behind a saved list, offline keeps the list with
  // its banner, and any other failure is unexpected, so it is an alert.
  const hasSavedList = events.length > 0;
  const loadFailure = useLoadFailure(eventsQuery, hasSavedList);
  const failed = isError && !isConnectionError(error);
  useEffect(() => {
    if (failed && hasSavedList) {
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
  // Short lists are already grouped by status, so Filter waits until the list is long.
  // It stays while a filter is on, so the person can always turn it off.
  const showFilter = shown.length > FILTER_MIN_EVENTS || (hasEvents && filters.filtersActive);

  // A roll on its last day counts down by the minute (03.3). One that closes
  // while Home is open is fetched again, so it moves below with the closed ones.
  const [now, setNow] = useState(() => new Date());
  const countingDown = groups.live.some((event) => isLastDay(event, now));
  useEffect(() => {
    if (!countingDown) return;
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS);
    return () => clearInterval(timer);
  }, [countingDown]);
  const rollClosed = groups.live.some((event) => hasClosed(event, now));
  useEffect(() => {
    if (rollClosed) void refetch({ cancelRefetch: false });
  }, [rollClosed, refetch]);

  // Against the time it is read, not `now`, which only ticks while a roll is on its last day.
  const savedAtLabel = dataUpdatedAt ? formatSavedAt(dataUpdatedAt) : null;

  return {
    groups,
    /** The roll going from the list, while it goes: its id and the strip it had. */
    leavingEventPreview: leaving && !reduceMotion ? { id: leaving.roll.event.id, photos: leaving.roll.photos } : null,
    /** Unfiltered membership — drives first-run. */
    hasEvents,
    /** Filtered list is empty while the caller still has events. */
    filtersEmpty,
    /** Home shows Filter: the list is long, or a filter is on. */
    showFilter,
    filters,
    isLoading,
    /** The list didn't load, offline or failed, and there is none saved to show instead. */
    loadFailure,
    retryingLoad: isFetching,
    isRefreshing: isRefetching,
    isOffline,
    savedAtLabel,
    now,
    profileAvatar: { userId: user?.id ?? "", name: user?.details?.name, uri: user?.details?.avatarUrl },
    onRefresh: () => {
      if (!user?.id) return;
      void refetch({ cancelRefetch: false });
    },
    onNewEvent: () => router.push("/events/create"),
    // 06.1: the header's scanner and "Join with an invite" both open the scanner.
    onScan: () => router.push("/join"),
    onOpenEvent: (event: Event) => router.push(`/events/${event.id}`),
    onOpenCard: () => router.push("/account-settings"),
  };
};
