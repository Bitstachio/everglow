import { AppIcon } from "@/components/ui/app-icon";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Display, Wordmark } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { FilmStrip, type StripFrame } from "@/components/ui/film-strip";
import { FilterButton } from "@/components/ui/filter-button";
import { IconButton } from "@/components/ui/icon-button";
import { PencilNote } from "@/components/ui/pencil-note";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { colorTokens } from "@/theme/tokens";
import { QrCode } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { type ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import Animated, { Easing, FadeOut, LinearTransition } from "react-native-reanimated";
import { EventCard } from "../components/event-card";
import { HomeEventsFiltersSheet } from "../components/home-events-filters-sheet";
import { useEventsScreen } from "../hooks/use-events-screen";
import { LEAVE_MOTION } from "../lib/left-event";
import type { Event } from "../types";

const UNEXPOSED: StripFrame[] = [1, 2, 3, 4].map((n) => ({ key: String(n), number: n }));

// First run: the first frame is circled for the roll they are about to start.
const FIRST_ROLL: StripFrame[] = UNEXPOSED.map((frame, i) => (i === 0 ? { ...frame, circled: true } : frame));

// 13.3: the roll you left fades, then the cards below close the gap.
const LEAVE_FADE = FadeOut.duration(LEAVE_MOTION.fadeMs).easing(Easing.out(Easing.quad));
const CLOSE_UP = LinearTransition.duration(LEAVE_MOTION.slideMs)
  .delay(LEAVE_MOTION.slideDelayMs)
  .easing(Easing.out(Easing.cubic));

/** One row of the list. It only moves while the roll you left goes; any other change to the list is instant. */
const ListRow = ({ moving, children }: { moving: boolean; children: ReactNode }) => (
  <Animated.View layout={moving ? CLOSE_UP : undefined} exiting={moving ? LEAVE_FADE : undefined}>
    {children}
  </Animated.View>
);

// While loading, each event is a blank card until the list arrives.
const CardSkeleton = () => <View className="mx-5 h-36 rounded-paper bg-sheet" />;

const EventsScreen = () => {
  const { t } = useTranslation(["home", "common"]);
  const {
    groups,
    leavingEventPreview,
    hasEvents,
    filtersEmpty,
    showFilter,
    filters,
    isLoading,
    loadFailure,
    retryingLoad,
    isRefreshing,
    isOffline,
    savedAtLabel,
    now,
    profileAvatar,
    onRefresh,
    onNewEvent,
    onScan,
    onOpenEvent,
    onOpenCard,
  } = useEventsScreen();

  const showFirstRun = !isLoading && !hasEvents && !isOffline && !loadFailure;
  // Archive rule only when closed sits under live/upcoming — not for a closed-only list.
  const showClosedHeading = groups.closed.length > 0 && (groups.live.length > 0 || groups.upcoming.length > 0);
  const moving = leavingEventPreview !== null;
  // The roll you left can't be opened while it goes.
  const openEvent = (event: Event) => (event.id === leavingEventPreview?.id ? undefined : () => onOpenEvent(event));
  // Offline, each roll says when it was last loaded (03.5).
  const offlineAsOf = isOffline ? savedAtLabel : null;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <View className="h-11 flex-row items-center justify-between px-5">
        <Wordmark />
        <View className="flex-row items-center gap-3">
          <IconButton accessibilityLabel={t("header.scanner")} onPress={onScan}>
            <AppIcon icon={QrCode} size="sm" color={colorTokens.text} />
          </IconButton>
          <Pressable
            testID="events-profile-button"
            accessibilityRole="button"
            accessibilityLabel={t("header.labCard")}
            onPress={onOpenCard}
          >
            <Avatar {...profileAvatar} size="header" />
          </Pressable>
        </View>
      </View>

      {/* With nothing saved, the offline state below says it instead. */}
      {isOffline && !loadFailure ? (
        <View className="mx-5 mb-3 mt-2.5 flex-row items-center justify-between border-b border-t border-outline-soft py-2">
          <EdgePrint tone="text">{t("offline.edge")}</EdgePrint>
          <EdgePrint>{t("offline.note")}</EdgePrint>
        </View>
      ) : null}

      {showFilter ? (
        <View className="flex-row items-center justify-end px-5 pb-2 pt-1">
          <FilterButton
            testID="home-events-filter"
            active={filters.filtersActive}
            label={filters.filtersActive ? t("filters.on") : t("filters.label")}
            accessibilityLabel={t("filters.label")}
            onPress={filters.openFilters}
          />
        </View>
      ) : null}

      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-6 pt-3.5"
        refreshControl={<RefreshControl testID="home-refresh" refreshing={isRefreshing} onRefresh={onRefresh} />}
      >
        {isLoading ? (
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
          <View className="mt-9.5">
            <FilmStrip frames={FIRST_ROLL} />
            <View className="-mt-1 ml-34 self-start -rotate-4">
              <PencilNote>{t("firstRun.note")}</PencilNote>
            </View>
            <View className="mt-6 px-5">
              <EdgePrint className="mb-3">{t("firstRun.edge")}</EdgePrint>
              <Display dim={t("firstRun.body")}>{t("firstRun.title")}</Display>
            </View>
          </View>
        ) : filtersEmpty ? (
          <View testID="home-filters-empty" className="mt-9.5 px-5">
            <Display dim={t("filters.noMatches.body")}>{t("filters.noMatches.title")}</Display>
            <View className="mt-6">
              <Button title={t("filters.reset")} variant="secondary" onPress={filters.clearFilters} />
            </View>
          </View>
        ) : (
          <View className="gap-5.5">
            {groups.live.map((event) => (
              <ListRow key={event.id} moving={moving}>
                <EventCard event={event} now={now} savedAt={offlineAsOf} onPress={openEvent(event)} />
              </ListRow>
            ))}
            {groups.upcoming.map((event) => (
              <ListRow key={event.id} moving={moving}>
                <EventCard event={event} now={now} savedAt={offlineAsOf} onPress={openEvent(event)} />
              </ListRow>
            ))}
            {showClosedHeading ? (
              <ListRow key="closed-heading" moving={moving}>
                <View className="mx-5 mb-1.5 mt-7.75 flex-row items-center justify-between border-t-2 border-text pt-2.5">
                  <EdgePrint tone="text">{t("closed.heading", { count: groups.closed.length })}</EdgePrint>
                  <EdgePrint>{t("closed.note")}</EdgePrint>
                </View>
              </ListRow>
            ) : null}
            {groups.closed.map((event) => (
              <ListRow key={event.id} moving={moving}>
                <EventCard event={event} now={now} savedAt={offlineAsOf} onPress={openEvent(event)} />
              </ListRow>
            ))}
          </View>
        )}
      </ScrollView>

      <View className="gap-3 px-5 pb-1">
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

      <FilmGrain />
    </SafeAreaView>
  );
};

export default EventsScreen;
