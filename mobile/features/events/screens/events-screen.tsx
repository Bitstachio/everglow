import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Display, Wordmark } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { FilterButton } from "@/components/ui/filter-button";
import { RefreshControl } from "@/components/ui/refresh-control";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { memo, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, FadeOut, LinearTransition } from "react-native-reanimated";
import { EventCard } from "../components/event-card";
import { HomeEventsFiltersSheet } from "../components/home-events-filters-sheet";
import { useEventsScreen } from "../hooks/use-events-screen";
import { readsTheSame } from "../lib/events";
import { saysPhotosAreRemoved } from "../lib/invite-status";
import { LEAVE_MOTION } from "../lib/left-event";
import type { Event } from "../types";

// 13.3: the roll you left fades, then the cards below close the gap.
const LEAVE_FADE = FadeOut.duration(LEAVE_MOTION.fadeMs).easing(Easing.out(Easing.quad));
const CLOSE_UP = LinearTransition.duration(LEAVE_MOTION.slideMs)
  .delay(LEAVE_MOTION.slideDelayMs)
  .easing(Easing.out(Easing.cubic));

/** The picture is 35. This makes 51 high and 52 wide, and ends before the filter button on its left. */
const PROFILE_HIT_SLOP = { top: 8, bottom: 8, left: 5, right: 12 };

/** One row of the list: an event, or the heading above the closed ones. */
type HomeRow = { key: string; event: Event } | { key: "closed-heading"; event?: undefined };

/** A row only fades while the roll you left goes; any other change to the list is instant. */
const ListRow = ({ moving, children }: { moving: boolean; children: ReactNode }) => (
  <Animated.View exiting={moving ? LEAVE_FADE : undefined}>{children}</Animated.View>
);

type EventRowProps = {
  event: Event;
  now: Date;
  savedAt: string | null;
  moving: boolean;
  /** The event you left can't be opened while it goes. */
  leaving: boolean;
  onOpen: (event: Event) => void;
};

/**
 * One event in the list. It renders again only when what it shows changes: a
 * refresh or a filter leaves it alone, and the clock reaches only an event on
 * its last day.
 */
const EventRow = memo(
  ({ event, now, savedAt, moving, leaving, onOpen }: EventRowProps) => (
    <ListRow moving={moving}>
      <EventCard event={event} now={now} savedAt={savedAt} onPress={leaving ? undefined : () => onOpen(event)} />
    </ListRow>
  ),
  (before, after) =>
    before.event === after.event &&
    before.savedAt === after.savedAt &&
    before.moving === after.moving &&
    before.leaving === after.leaving &&
    before.onOpen === after.onOpen &&
    (before.now === after.now || readsTheSame(after.event, before.now, after.now)),
);
EventRow.displayName = "EventRow";

const RowGap = () => <View className="h-5.5" />;

// The animated list takes no class names, so its padding is a view at each end.
const ListTop = () => <View className="h-3.5" />;
const ListBottom = () => <View className="h-6" />;

// While loading, each event is a blank card until the list arrives.
const CardSkeleton = () => <View className="mx-5 h-36 rounded-paper bg-sheet" />;

const EventsScreen = () => {
  const { t } = useTranslation(["home", "common"]);
  const {
    groups,
    leavingEventPreview,
    hasEvents,
    filtersEmpty,
    filters,
    isLoading,
    loadFailure,
    retryingLoad,
    isRefreshing,
    isOffline,
    isUnreachable,
    savedAtLabel,
    now,
    profileAvatar,
    onRefresh,
    onNewEvent,
    onScan,
    onOpenEvent,
    onOpenCard,
  } = useEventsScreen();

  const showsSaved = isOffline || isUnreachable;
  const showFirstRun = !isLoading && !hasEvents && !showsSaved && !loadFailure;
  // Archive rule only when closed sits under live/upcoming — not for a closed-only list.
  const showClosedHeading = groups.closed.length > 0 && (groups.live.length > 0 || groups.upcoming.length > 0);
  const moving = leavingEventPreview !== null;
  // Out of reach, each roll says when it was last loaded.
  const savedAsOf = showsSaved ? savedAtLabel : null;

  const rows: HomeRow[] =
    isLoading || loadFailure
      ? []
      : [
          ...[...groups.live, ...groups.upcoming].map((event) => ({ key: event.id, event })),
          ...(showClosedHeading ? [{ key: "closed-heading" as const }] : []),
          ...groups.closed.map((event) => ({ key: event.id, event })),
        ];

  /** In the list's place while it has no rows. */
  const emptyState = isLoading ? (
    <View testID="home-loading" className="gap-5.5">
      <CardSkeleton />
      <CardSkeleton />
      <CardSkeleton />
    </View>
  ) : loadFailure ? (
    <View className="px-5">
      <ScreenState
        inline
        state="error"
        message={loadFailure.message}
        offline={loadFailure.offline}
        onRetry={onRefresh}
        retrying={retryingLoad}
      />
    </View>
  ) : showFirstRun ? (
    <View className="mt-9.5 px-5">
      <Display dim={t("firstRun.body")}>{t("firstRun.title")}</Display>
    </View>
  ) : filtersEmpty ? (
    <View testID="home-filters-empty" className="mt-9.5 px-5">
      <Display dim={t("filters.noMatches.body")}>{t("filters.noMatches.title")}</Display>
      <View className="mt-6">
        <Button title={t("filters.clear")} variant="secondary" onPress={filters.clearFilters} />
      </View>
    </View>
  ) : null;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      {/* Behind everything, so the event cards and their covers stay clear. */}
      <FilmGrain />
      <TopBar
        left={<Wordmark />}
        right={
          <View className="flex-row items-center gap-3">
            {hasEvents ? (
              <FilterButton
                testID="home-events-filter"
                active={filters.filtersActive}
                label={t("filters.on")}
                accessibilityLabel={t("filters.label")}
                onPress={filters.openFilters}
              />
            ) : null}
            <Pressable
              testID="events-profile-button"
              accessibilityRole="button"
              accessibilityLabel={t("header.labCard")}
              hitSlop={PROFILE_HIT_SLOP}
              onPress={onOpenCard}
              className="active:opacity-60"
            >
              <Avatar {...profileAvatar} size="header" />
            </Pressable>
          </View>
        }
      />

      {/* With nothing saved, the failed load below says it instead. */}
      {showsSaved && !loadFailure ? (
        <View className="mx-5 mb-3 mt-2.5 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-t border-outline-soft py-2">
          <EdgePrint tone="text">{t(isOffline ? "offline.edge" : "offline.unreachableEdge")}</EdgePrint>
          <EdgePrint>{t("offline.note")}</EdgePrint>
        </View>
      ) : null}

      {/* Only the cards near the screen are mounted: each one loads and draws a full cover. */}
      <Animated.FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item: { event } }) =>
          event ? (
            <EventRow
              event={event}
              now={now}
              savedAt={savedAsOf}
              moving={moving}
              leaving={event.id === leavingEventPreview?.id}
              onOpen={onOpenEvent}
            />
          ) : (
            <ListRow moving={moving}>
              <View className="mx-5 mb-1.5 mt-7.75 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t-2 border-text pt-2.5">
                <EdgePrint tone="text">{t("closed.heading", { count: groups.closed.length })}</EdgePrint>
                {groups.closed.some(saysPhotosAreRemoved) ? <EdgePrint>{t("closed.note")}</EdgePrint> : null}
              </View>
            </ListRow>
          )
        }
        ListHeaderComponent={ListTop}
        ListFooterComponent={ListBottom}
        ItemSeparatorComponent={RowGap}
        ListEmptyComponent={<View>{emptyState}</View>}
        itemLayoutAnimation={moving ? CLOSE_UP : undefined}
        initialNumToRender={8}
        windowSize={5}
        refreshControl={<RefreshControl testID="home-refresh" refreshing={isRefreshing} onRefresh={onRefresh} />}
      />

      <View className="gap-3 px-5 pb-footer pt-3">
        {showFirstRun ? (
          <>
            <Button testID="home-new-event" title={t("firstRun.startEvent")} onPress={onNewEvent} />
            <Button title={t("firstRun.joinInvite")} variant="secondary" forward onPress={onScan} />
          </>
        ) : (
          <>
            {/* Joining another event is as easy to find as starting one; the scanner also takes a pasted link. */}
            <View className="flex-row gap-3">
              <Button
                title={t("join")}
                variant="secondary"
                forward
                onPress={onScan}
                fullWidth={false}
                className="flex-1"
              />
              <Button
                testID="home-new-event"
                title={t("newEvent")}
                onPress={onNewEvent}
                disabled={isOffline}
                fullWidth={false}
                className="flex-1"
              />
            </View>
            {isOffline ? <EdgePrint className="self-center">{t("offline.waiting")}</EdgePrint> : null}
          </>
        )}
      </View>

      <HomeEventsFiltersSheet
        visible={filters.filtersVisible}
        draft={filters.draftFilters}
        onClose={filters.closeFilters}
        onToggleStatus={filters.toggleStatus}
        onToggleRole={filters.toggleRole}
        onChangeSort={filters.setSortDirection}
        onReset={filters.resetFilters}
        onApply={filters.applyFilters}
      />
    </SafeAreaView>
  );
};

export default EventsScreen;
