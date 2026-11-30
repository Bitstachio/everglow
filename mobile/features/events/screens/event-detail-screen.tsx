import { GalleryProgress, GallerySelectionBar, GalleryUnsaved, SaveRollSheet } from "../components/gallery-controls";
import { GalleryDeleteSheet } from "../components/gallery-delete-sheet";
import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { ContactFrame } from "@/components/ui/contact-frame";
import { Display } from "@/components/ui/display";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { IconButton } from "@/components/ui/icon-button";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Slip } from "@/components/ui/slip";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { formatDate, formatDateRange } from "@/lib/format-date";
import { colorTokens } from "@/theme/tokens";
import { DotsThree } from "phosphor-react-native";
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { FlatList, RefreshControl, Text, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrivalNote } from "../components/arrival-note";
import { NotesAsk } from "@/features/notifications/components/notes-ask";
import { FrameViewer } from "../components/frame-viewer/frame-viewer";
import { GalleryFiltersSheet } from "../components/gallery-filters-sheet";
import { GallerySectionHeader } from "../components/gallery-section-header";
import { RollBand } from "../components/roll-band";
import { RollCover } from "../components/roll-cover";
import { RollFooter, type FooterAction, type RollFooterProps } from "../components/roll-footer";
import { DeleteRollSlip } from "../components/delete-roll-slip";
import { LeaveRollSlip } from "../components/leave-roll-slip";
import { NeedOrganizerSlip } from "../components/need-organizer-slip";
import { RollMenu } from "../components/roll-menu";
import { RollNotice } from "../components/roll-notice";
import { RollOpened } from "../components/roll-opened";
import { ROLE_KEY, RollPeopleList } from "../components/roll-people-list";
import { PersonMenu } from "../components/person-menu";
import { RemovePersonSlip } from "../components/remove-person-slip";
import { BlockSlip } from "@/features/moderation/components/block-slip";
import { RollTrayLine } from "../components/roll-tray-line";
import { UnexposedRoll } from "../components/unexposed-roll";
import { useEventDetailScreen } from "../hooks/use-event-detail-screen";
import { closedOn } from "../lib/envelope";
import {
  bandStock,
  bandTime,
  frameSeed,
  organizerName,
  storagePair,
  type Duration,
  type SheetFrame,
} from "../lib/roll-page";
import { rollFrameCount } from "../lib/rolls";
import type { DevelopingFrame } from "../lib/upload-tray-view";
import { formatEventStorage, formatStorageBytes } from "../utils";

// Room under the sheet so the last row clears the shutter.
const FOOT_SPACE = 190;

/** A frame on the sheet: one on the roll, or one still developing from the tray. */
type SheetItem = { kind: "photo"; frame: SheetFrame } | { kind: "developing"; frame: DevelopingFrame };

const value = <EdgeValue>{null}</EdgeValue>;

/** The result of an action, for a few seconds over the foot of the roll. */
const Notice = ({ message, className = "", style }: { message: string; className?: string; style?: ViewStyle }) => (
  <View pointerEvents="none" className={`absolute left-5 right-5 items-center ${className}`.trim()} style={style}>
    <EdgePrint accessibilityLiveRegion="polite" tone="text" className="bg-sheet px-3 py-2 text-center">
      {message}
    </EdgePrint>
  </View>
);

/** A round button over the cover, darkened so it reads on any photo. */
const CoverButton = ({ children }: { children: ReactNode }) => (
  <View className="rounded-full bg-scrim">{children}</View>
);

const EventDetailScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const insets = useSafeAreaInsets();
  const screen = useEventDetailScreen();
  const { event, participants, frames, role, stage, now, lastDay } = screen;

  if (screen.isLoading || !event) {
    return (
      <View className="flex-1 items-center justify-center bg-ground">
        <Spinner size="large" label={t("common:actions.loading")} />
      </View>
    );
  }

  const organizer = organizerName(event, participants);
  const count = rollFrameCount(frames.length, event.photoCount);

  if (screen.openedVisible) {
    const opens = formatDate(event.galleryOpensAt);
    return (
      <RollOpened
        title={event.title}
        isOpenLine={t("opened.isOpen")}
        edge={
          event.galleryClosesAt
            ? t("opened.edge", {
                opens,
                closes: formatDate(event.galleryClosesAt),
                count: event.usage.members,
              })
            : t("opened.edgeOpenEnded", { opens, count: event.usage.members })
        }
        count={count}
        counterLabel={t("opened.counter")}
        counterAccessibilityLabel={t("opened.counterLabel", { count })}
        backLabel={t("common:actions.back")}
        action={
          role === "viewer"
            ? { title: t("opened.look"), mark: "▸", onPress: screen.onDismissOpened }
            : { title: t("opened.addFirst"), mark: "+", onPress: screen.onAddFirstPhotos }
        }
        onBack={screen.onDismissOpened}
      />
    );
  }

  const describe = (duration: Duration) =>
    duration.kind === "days"
      ? t("duration.days", { count: duration.days })
      : duration.hours > 0
        ? t("duration.hoursMinutes", { hours: duration.hours, minutes: duration.minutes })
        : t("duration.minutes", { minutes: duration.minutes });

  // 07.9 Closed: the photos are gone; the roll and its people stay. Just
  // closed, it says so over two crossed-out strips.
  if (stage === "closed") {
    const removedOn = closedOn(event);
    const edgeValues = { range: formatDateRange(event.galleryOpensAt, removedOn), count: event.usage.members };
    return (
      <SafeAreaView className="flex-1 bg-ground">
        <TopBar
          title={screen.closedJustNow ? t("closed.justNow") : t("closed.top", { date: formatDate(removedOn) })}
          left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
          right={
            <IconButton testID="roll-menu-button" accessibilityLabel={t("menu")} onPress={screen.onOpenMenu}>
              <AppIcon icon={DotsThree} size="sm" color={colorTokens.text} />
            </IconButton>
          }
        />
        <FlatList
          data={participants}
          keyExtractor={(participant) => participant.userId}
          refreshControl={
            <RefreshControl testID="event-detail-refresh" refreshing={screen.refreshing} onRefresh={screen.onRefresh} />
          }
          ListHeaderComponent={
            <View>
              <View className="px-5 pt-6">
                <Display className="text-text-2">{event.title}</Display>
                <EdgePrint className="mt-2.5">
                  {event.deactivatedAt ? t("closed.edgeCut", edgeValues) : t("closed.edge", edgeValues)}
                </EdgePrint>
              </View>
              {screen.closedJustNow ? (
                <UnexposedRoll
                  strips={2}
                  crossed
                  accessibilityLabel={t("closed.removedLabel", { date: formatDate(removedOn) })}
                />
              ) : (
                <UnexposedRoll
                  strips={3}
                  crossed
                  note={t("closed.removed", { date: formatDate(removedOn) })}
                  accessibilityLabel={t("closed.removedLabel", { date: formatDate(removedOn) })}
                />
              )}
              <EdgePrint className="mx-5 mt-8 border-b border-outline-soft pb-2.5">
                {t("closed.whoWasThere", { count: participants.length })}
              </EdgePrint>
            </View>
          }
          renderItem={({ item }) => (
            <View className="mx-5 min-h-12 flex-row items-center justify-between border-b border-line py-3">
              <Text className="font-sans-medium text-name text-text" numberOfLines={1}>
                {item.name}
              </Text>
              {item.accessLevel === "ORGANIZER" ? <EdgePrint>{t("closed.organizer")}</EdgePrint> : null}
            </View>
          )}
          contentContainerStyle={{ paddingBottom: 32 }}
        />
        {screen.arrivalNote ? (
          <View pointerEvents="none" className="absolute bottom-8 left-5 right-5">
            <ArrivalNote label={screen.arrivalNote} />
          </View>
        ) : null}
        {/* A failed Leave, or someone an organizer took off the roll. */}
        {screen.notice ? <Notice message={screen.notice} className="bottom-8" /> : null}
        <Sheets screen={screen} />
        <NotesAsk {...screen.notesAsk} />
        <FilmGrain />
      </SafeAreaView>
    );
  }

  const time = bandTime(event, now);
  const stock = bandStock(stage, role);
  const used = formatStorageBytes(Number(event.usage.storageBytes));

  const stockText =
    stock.kind === "hidden" ? (
      t("band.hidden")
    ) : stock.kind === "frames" ? (
      <Trans t={t} i18nKey="band.photos" values={{ count }} components={{ value }} />
    ) : event.limits.storageBytes === null ? (
      <Trans t={t} i18nKey="band.storageNoLimit" values={{ used }} components={{ value }} />
    ) : (
      <Trans
        t={t}
        i18nKey="band.storage"
        values={storagePair(Number(event.usage.storageBytes), Number(event.limits.storageBytes))}
        components={{ value }}
      />
    );

  const viewerBand = role === "viewer" && stage !== "suspended";

  const timeText =
    time.kind === "opensIn" ? (
      <Trans t={t} i18nKey="band.opensIn" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : time.kind === "left" ? (
      <Trans t={t} i18nKey="band.left" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : (
      t(`band.${time.kind}`)
    );

  const sub =
    stage === "upcoming"
      ? role === "organizer"
        ? event.galleryWindowDays
          ? t("sub.upcomingOrganizer", { when: formatDate(event.galleryOpensAt), days: event.galleryWindowDays })
          : t("sub.upcomingOrganizerOpenEnded", { when: formatDate(event.galleryOpensAt) })
        : organizer
          ? t("sub.upcomingParticipant", { when: formatDate(event.galleryOpensAt), organizer })
          : t("sub.upcomingOrganizerOpenEnded", { when: formatDate(event.galleryOpensAt) })
      : stage === "suspended"
        ? organizer
          ? t("sub.hidden", { date: formatDate(event.date), organizer })
          : t("sub.hiddenNoOrganizer", { date: formatDate(event.date) })
        : organizer
          ? t("sub.open", { date: formatDate(event.date), organizer })
          : t("sub.openNoOrganizer", { date: formatDate(event.date) });

  const save: FooterAction = {
    title:
      screen.progress?.kind === "save"
        ? t("footer.saving", { done: screen.progress.done, total: screen.progress.total })
        : t("footer.saveAll"),
    accessibilityLabel: t("footer.saveAllLabel"),
    onPress: screen.onSaveAll,
    disabled: count === 0 || screen.busy !== null,
  };
  const people: FooterAction = {
    title: t("footer.people"),
    accessibilityLabel: t("footer.peopleLabel"),
    onPress: screen.onOpenPeople,
  };
  const invite: FooterAction = {
    title: t("footer.invite"),
    accessibilityLabel: t("footer.inviteLabel"),
    onPress: screen.onOpenEnvelope,
  };
  const moreRoom: FooterAction = {
    title: t("footer.moreRoom"),
    accessibilityLabel: t("footer.moreRoomLabel"),
    onPress: screen.onOpenSettings,
  };

  const footer: RollFooterProps = (() => {
    switch (stage) {
      case "upcoming":
        return role === "organizer"
          ? { kind: "leader", title: t("footer.sendEnvelope"), mark: "↗", onPress: screen.onOpenEnvelope }
          : {
              kind: "locked",
              label: t("footer.opensAt", { when: formatDate(event.galleryOpensAt) }),
              accessibilityLabel: t("footer.lockedLabel", { when: formatDate(event.galleryOpensAt) }),
            };
      case "underReview":
        return { kind: "locked", label: t("footer.onHold"), accessibilityLabel: t("footer.onHold"), save };
      case "suspended":
        return role === "organizer" && event.galleryState !== "CLOSED"
          ? {
              kind: "text",
              action: { title: t("footer.cut"), accessibilityLabel: t("footer.cutLabel"), onPress: screen.onCut },
            }
          : { kind: "none" };
      default:
        if (role === "viewer") return { kind: "viewer", note: t("footer.viewerNote"), save, right: people };
        // 08.7: at the limit the shutter locks for everyone. Organizers can make room; others are told who to ask.
        if (screen.isFull) {
          const label =
            role === "organizer"
              ? t("footer.full")
              : organizer
                ? t("footer.fullParticipant", { organizer })
                : t("footer.fullParticipantNoOrganizer");
          return {
            kind: "locked",
            label,
            accessibilityLabel: t("footer.fullLabel"),
            save,
            right: role === "organizer" ? moreRoom : people,
          };
        }
        return {
          kind: "shutter",
          shutterLabel: screen.preparing ? t("footer.preparing") : t("footer.addPhotos"),
          progress: screen.preparing ? t("footer.preparing") : undefined,
          busy: screen.preparing,
          onShutter: screen.onAddPhotos,
          save,
          right: role === "organizer" ? invite : people,
          circled: (stage === "empty" || lastDay) && !screen.preparing,
          note: stage === "empty" && !screen.preparing ? t("footer.firstShot") : undefined,
        };
    }
  })();

  const showsSheet = stage === "open" || stage === "underReview";

  const header = (
    <View>
      <RollCover
        eventId={event.id}
        uri={stage === "suspended" ? null : event.coverUrl}
        title={event.title}
        sub={sub}
        dim={stage === "upcoming"}
      />
      <RollBand
        stock={stockText}
        time={timeText}
        // Viewers see their role where the people count goes; People is in their footer (07.7).
        people={
          viewerBand ? (
            t("band.viewer")
          ) : (
            <Trans t={t} i18nKey="band.people" values={{ count: event.usage.members }} components={{ value }} />
          )
        }
        peopleLabel={viewerBand ? t("band.viewer") : t("band.peopleLabel", { count: event.usage.members })}
        onPeople={viewerBand || screen.selecting ? undefined : screen.onOpenPeople}
        circleTime={(stage === "upcoming" && role === "organizer") || lastDay}
        circleStock={screen.isFull}
      />
      {stage === "underReview" ? <RollNotice edge={t("notice.reviewEdge")} body={t("notice.reviewBody")} /> : null}
      {stage === "suspended" ? (
        <RollNotice
          pencil
          edge={t("notice.suspendedEdge")}
          body={t("notice.suspendedBody")}
          more={{ title: t("notice.whatThisMeans"), onPress: screen.onOpenRules }}
        />
      ) : null}
      {stage === "upcoming" || stage === "suspended" ? <UnexposedRoll strips={2} /> : null}
      {stage === "empty" || showsSheet ? (
        <GallerySectionHeader
          count={screen.galleryCount}
          filterActive={screen.filterActive}
          showFilter={count > 0}
          onFilterPress={screen.onOpenFilters}
        />
      ) : null}
    </View>
  );

  const frameBy = (frame: SheetFrame) => frame.by ?? (frame.deleted ? t("photo.deletedAccount") : null);
  const frameLabel = (frame: SheetFrame) => {
    const by = frameBy(frame);
    const label = by
      ? t("photo.labelBy", { number: frame.number, name: by })
      : t("photo.label", { number: frame.number });
    return frame.isNew ? t("photo.new", { label }) : label;
  };

  const renderFrame = ({ item }: { item: SheetItem }) => (
    <View className="w-1/3 p-0.5">
      {item.kind === "photo" ? (
        <ContactFrame
          testID="roll-frame"
          uri={item.frame.photo.thumbnailUrl}
          cacheKey={`photo:${item.frame.photo.id}:thumbnail`}
          placeholderUri={screen.localFileFor(item.frame.photo.id)}
          onPreviewReady={() => screen.onPreviewReady(item.frame.photo.id)}
          number={item.frame.number}
          isNew={item.frame.isNew}
          ringSeed={frameSeed(item.frame.photo.id)}
          selected={screen.selectedIds.has(item.frame.photo.id)}
          onLongPress={() => screen.onSelectFrame(item.frame)}
          accessibilityLabel={frameLabel(item.frame)}
          // Marking without a long press: an action for screen readers and switch control.
          accessibilityHint={screen.selecting ? undefined : t("gallery.markHint")}
          accessibilityActions={[
            {
              name: "mark",
              label: screen.selectedIds.has(item.frame.photo.id) ? t("gallery.unmark") : t("gallery.mark"),
            },
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "mark") screen.onSelectFrame(item.frame);
          }}
          onPress={() => screen.onOpenFrame(item.frame)}
        />
      ) : (
        <ContactFrame
          testID="roll-frame-developing"
          uri={item.frame.item.uri}
          number={item.frame.number}
          develop={item.frame.develop}
          crossed={item.frame.crossed}
          accessibilityLabel={
            item.frame.crossed
              ? t("tray.photoFailed", { number: item.frame.number })
              : t("tray.photoDeveloping", { number: item.frame.number })
          }
          onPress={screen.onOpenTray}
        />
      )}
    </View>
  );

  const sheetItems: SheetItem[] = showsSheet
    ? [
        ...screen.developing.map((frame) => ({ kind: "developing" as const, frame })),
        ...frames.map((frame) => ({ kind: "photo" as const, frame })),
      ]
    : [];

  // 08.2 / 08.4: one line over the shutter while the tray has something to say.
  const trayNeedsAttention = screen.tray.retryable + screen.tray.noRoom + screen.tray.closed + screen.tray.rejected > 0;
  const trayLine = (() => {
    const tray = screen.tray;
    const open: FooterAction = {
      title: t("tray.line.open"),
      accessibilityLabel: t(trayNeedsAttention ? "tray.line.openFailedLabel" : "tray.line.openLabel"),
      onPress: screen.onOpenTray,
    };
    if (tray.inFlight > 0) {
      // Files that didn't take aren't developing: they count in their own line once these finish.
      const total = tray.inFlight + tray.developed;
      return {
        text: t("tray.line.developing", { current: Math.min(tray.developed + 1, total), total }),
        action: open,
      };
    }
    if (tray.retryable > 0) {
      return {
        text:
          tray.offline === tray.retryable
            ? t("tray.line.offline", { count: tray.retryable })
            : t("tray.line.didntTake", { count: tray.retryable }),
        action: open,
      };
    }
    if (tray.noRoom > 0) return { text: t("tray.line.noRoom", { count: tray.noRoom }), action: open };
    if (tray.closed > 0) return { text: t("tray.line.closed", { count: tray.closed }), action: open };
    if (tray.rejected > 0) return { text: t("tray.line.cantAdd", { count: tray.rejected }), action: open };
    return null;
  })();

  // Over the footer: a save or share under way, or what the last save didn't save.
  const galleryStatus = screen.openFrame ? null : screen.busy ? (
    <GalleryProgress
      label={progressLabel(t, screen.progress)}
      onStop={screen.progress ? screen.onStopExport : undefined}
    />
  ) : screen.unsavedCount > 0 ? (
    <GalleryUnsaved count={screen.unsavedCount} onRetry={screen.onRetrySave} onDismiss={screen.onDismissUnsaved} />
  ) : null;

  return (
    <View className="flex-1 bg-ground">
      <FlatList
        testID="roll-sheet"
        data={sheetItems}
        keyExtractor={(item) => (item.kind === "photo" ? item.frame.photo.id : item.frame.item.key)}
        numColumns={3}
        renderItem={renderFrame}
        // Selection only swaps overlay controls; keep the content height and scroll position unchanged.
        ListHeaderComponent={header}
        ListEmptyComponent={
          screen.filterEmpty ? (
            <View className="px-5 py-8">
              <Text className="font-sans text-body text-text">{t("gallery.filter.emptyTitle")}</Text>
              <Text className="mt-1 font-sans text-body text-text-2">{t("gallery.filter.emptyBody")}</Text>
              <View className="mt-6 flex-row gap-3">
                <View className="flex-1">
                  <Button title={t("gallery.filter.clear")} variant="secondary" onPress={screen.onClearFilters} />
                </View>
                <View className="flex-1">
                  <Button title={t("viewer.retry")} variant="secondary" onPress={screen.onRefresh} />
                </View>
              </View>
            </View>
          ) : null
        }
        onEndReached={screen.loadMore}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          screen.loadingMore ? (
            <Spinner label={t("common:actions.loading")} />
          ) : screen.galleryError && !screen.filterEmpty ? (
            <View className="px-5">
              <Button title={t("viewer.retry")} onPress={screen.onRefresh} />
            </View>
          ) : null
        }
        columnWrapperClassName="px-0.5"
        contentContainerStyle={{ paddingBottom: FOOT_SPACE + insets.bottom }}
        refreshControl={
          <RefreshControl testID="event-detail-refresh" refreshing={screen.refreshing} onRefresh={screen.onRefresh} />
        }
      />

      {screen.selecting ? (
        <View
          className="absolute left-0 right-0 top-0 border-b border-line bg-ground"
          style={{ paddingTop: insets.top }}
        >
          <TopBar
            title={t(role === "organizer" ? "gallery.markedOrganizer" : "gallery.marked", {
              count: screen.selectedCount,
              mine: screen.selectedMineCount,
            })}
            left={
              <Button
                title={t("gallery.cancel")}
                fullWidth={false}
                variant="ghost"
                onPress={screen.onCancelSelection}
                disabled={!!screen.busy}
              />
            }
            right={
              <Button
                title={t("gallery.all")}
                fullWidth={false}
                variant="ghost"
                onPress={screen.onSelectAll}
                disabled={!!screen.busy}
              />
            }
          />
        </View>
      ) : (
        <View className="absolute left-0 right-0 flex-row justify-between px-5" style={{ top: insets.top + 8 }}>
          <CoverButton>
            <BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />
          </CoverButton>
          <CoverButton>
            <IconButton testID="roll-menu-button" accessibilityLabel={t("menu")} onPress={screen.onOpenMenu}>
              <AppIcon icon={DotsThree} size="sm" color={colorTokens.text} />
            </IconButton>
          </CoverButton>
        </View>
      )}

      {screen.selecting ? (
        <View className="absolute bottom-0 left-0 right-0 bg-ground" style={{ paddingBottom: insets.bottom }}>
          {galleryStatus}
          <GallerySelectionBar
            count={screen.selectedCount}
            deleteCount={screen.selectedDeletableCount}
            busy={!!screen.busy}
            onSave={screen.onSaveSelection}
            onShare={screen.onShareSelection}
            onDelete={screen.onDeleteSelection}
          />
        </View>
      ) : (
        <RollFooter {...footer} bottomInset={insets.bottom} status={galleryStatus} />
      )}

      {!screen.selecting && trayLine && (!screen.notice || trayNeedsAttention) ? (
        <View className="absolute left-0 right-0" style={{ bottom: insets.bottom + FOOT_SPACE - 52 }}>
          <RollTrayLine text={trayLine.text} action={trayLine.action} needsAttention={trayNeedsAttention} />
        </View>
      ) : null}

      {screen.notice && !screen.openFrame ? (
        <Notice
          message={screen.notice}
          style={{ bottom: insets.bottom + FOOT_SPACE + (trayLine && trayNeedsAttention ? 4 : -40) }}
        />
      ) : null}

      {screen.arrivalNote ? (
        // At the foot of the roll, over the controls, as drawn (06.7).
        <View
          pointerEvents="none"
          className="absolute left-5 right-5"
          style={{ bottom: insets.bottom + FOOT_SPACE - 40 }}
        >
          <ArrivalNote label={screen.arrivalNote} />
        </View>
      ) : null}

      <FilmGrain />
      <Sheets screen={screen} />
      <NotesAsk {...screen.notesAsk} />
    </View>
  );
};

/** Everything that opens over the roll: the menu, people, slips, the envelope, a frame. */
const Sheets = ({ screen }: { screen: ReturnType<typeof useEventDetailScreen> }) => {
  const { t } = useTranslation(["event", "report"]);
  const { event, role } = screen;
  if (!event) return null;

  const organizer = organizerName(event, screen.participants);
  const closed = screen.closedWhileSending;
  const room = screen.roomCheck;

  return (
    <>
      <BottomSheet
        testID="roll-dialog"
        visible={screen.sheet !== null}
        onClose={screen.onCloseSheet}
        onClosed={screen.onSheetClosed}
      >
        {screen.sheet === "closedSending" && closed ? (
          // 08.8: the gallery closed while photos were sending. There's no Retry.
          <Slip
            edge={t("closedSending.edge", {
              when: formatDate(event.galleryState === "CLOSED" ? closedOn(event) : closed.at),
            })}
            title={t("closedSending.title", { count: screen.tray.closed })}
            body={closed.landed > 0 ? t("closedSending.body", { count: closed.landed }) : t("closedSending.bodyNone")}
          >
            <Button title={t("closedSending.ok")} mark="✓" onPress={screen.onDismissClosed} />
          </Slip>
        ) : null}

        {screen.sheet === "menu" ? (
          <RollMenu
            role={role}
            canOpenSettings={role === "organizer" && event.status !== "SUSPENDED"}
            canCut={role === "organizer" && event.galleryState !== "CLOSED"}
            canDelete={screen.canDeleteRoll}
            canLeave={screen.canLeave}
            reports={
              screen.canReviewReports ? { toCheck: screen.reportsToCheck, onOpen: screen.onOpenReports } : undefined
            }
            onSendEnvelope={screen.onOpenEnvelope}
            onOpenRollCall={screen.onOpenPeople}
            onOpenSettings={screen.onOpenSettings}
            onCut={screen.onCut}
            onDelete={screen.onDeleteRoll}
            onReportRoll={screen.onReportRoll}
            onLeave={screen.onLeave}
          />
        ) : null}

        {screen.sheet === "deleteRoll" ? (
          <DeleteRollSlip {...screen.deleteRollSlip} onKeep={screen.onCloseSheet} />
        ) : null}

        {screen.sheet === "people" ? (
          <RollPeopleList
            participants={screen.participants}
            currentUserId={screen.currentUserId}
            onPerson={screen.onOpenPerson}
          />
        ) : null}

        {screen.sheet === "person" && screen.person ? (
          <PersonMenu
            person={screen.person}
            roleLabel={t(ROLE_KEY[screen.person.accessLevel])}
            onReport={screen.onReportPerson}
            onBlock={screen.onBlockPerson}
            onUnblock={screen.onUnblockPerson}
            onRemove={screen.canRemovePerson ? screen.onRemovePerson : undefined}
          />
        ) : null}

        {screen.sheet === "block" && screen.rollBlocking ? (
          <BlockSlip
            name={screen.rollBlocking.name}
            busy={screen.rollBlocking.busy}
            error={screen.rollBlocking.error}
            onConfirm={screen.onConfirmBlock}
            onCancel={screen.onCancelBlock}
          />
        ) : null}

        {screen.sheet === "leave" ? (
          <LeaveRollSlip
            rollTitle={event.title}
            frameCount={screen.leaveFrameCount}
            closed={screen.leaveClosed}
            photos={screen.leavePhotos}
            error={screen.leaveError}
            isLeaving={screen.isLeaving}
            onChoose={screen.onChooseLeavePhotos}
            onConfirm={screen.onConfirmLeave}
            onStay={screen.onCloseSheet}
          />
        ) : null}

        {screen.sheet === "needOrganizer" ? (
          <NeedOrganizerSlip onOpenPeople={screen.onOpenPeople} onStay={screen.onCloseSheet} />
        ) : null}

        {screen.sheet === "room" && room ? (
          // 08.6: not enough room for everything picked.
          <Slip
            edge={formatEventStorage(event)}
            title={
              room.fits.length > 0
                ? t("room.title", { fits: room.fits.length, wanted: room.wanted })
                : t("room.noneTitle")
            }
            body={roomBody(t, room.fits.length, formatStorageBytes(room.leftBytes), role, organizer)}
          >
            {room.fits.length > 0 ? (
              <Button title={t("room.send", { count: room.fits.length })} mark="▸" onPress={screen.onSendWhatFits} />
            ) : null}
            <Button
              title={t("room.pickAgain")}
              variant={room.fits.length > 0 ? "secondary" : "primary"}
              mark="‹"
              onPress={screen.onPickAgain}
            />
          </Slip>
        ) : null}

        {screen.sheet === "remove" && screen.removing ? (
          <RemovePersonSlip
            name={screen.removing.name || t("people.unknown")}
            frameCount={screen.removing.photoCount}
            busy={screen.isRemoving}
            onConfirm={screen.onConfirmRemove}
            onCancel={screen.onBackToPeople}
          />
        ) : null}
      </BottomSheet>

      <GalleryFiltersSheet
        visible={screen.filtersOpen}
        draft={screen.draftFilters}
        participants={screen.participants}
        currentUserId={screen.currentUserId}
        onClose={screen.onCloseFilters}
        onToggleAddedBy={screen.onToggleFilterAddedBy}
        onSetAddedBy={screen.onSetFilterAddedBy}
        onResetAddedBy={screen.onResetAddedByFilter}
        onChangeUploadedFrom={screen.onChangeUploadedFrom}
        onChangeUploadedTo={screen.onChangeUploadedTo}
        onReset={screen.onResetFilters}
        onApply={screen.onApplyFilters}
      />

      <SaveRollSheet
        visible={screen.saveAllPhotos !== null}
        count={screen.saveCount}
        ownCount={screen.ownPhotoCount}
        includeMine={screen.includeMine}
        onToggle={screen.onToggleIncludeMine}
        onClose={screen.onCloseSaveAll}
        onClosed={screen.onSaveSheetClosed}
        onSave={screen.onConfirmSaveAll}
      />
      {!screen.openFrame ? (
        <GalleryDeleteSheet
          targets={screen.deleteTargets}
          busy={screen.busy === "delete"}
          onClose={screen.onCancelDelete}
          onConfirm={screen.onConfirmDelete}
        />
      ) : null}
      <FrameViewer
        frame={screen.openFrame}
        frames={screen.frames}
        canDelete={screen.openFrameIsDeletable}
        isOwn={!!screen.currentUserId && screen.openFrame?.photo.addedById === screen.currentUserId}
        busy={!!screen.busy}
        progressLabel={progressLabel(t, screen.progress)}
        onStop={screen.progress ? screen.onStopExport : undefined}
        notice={screen.notice}
        unsavedCount={screen.unsavedCount}
        onRetrySave={screen.onRetrySave}
        onDismissUnsaved={screen.onDismissUnsaved}
        onClose={screen.onCloseFrame}
        onRetry={screen.onRetryFrame}
        onSave={screen.onSaveFrame}
        onShare={screen.onShareFrame}
        onDelete={screen.onDeleteFrame}
        onMove={screen.onMoveFrame}
        onLoadMore={screen.loadMore}
        hasMore={screen.hasMore}
        deleteTargets={screen.openFrame ? screen.deleteTargets : null}
        isDeleting={screen.busy === "delete"}
        onCancelDelete={screen.onCancelDelete}
        onConfirmDelete={screen.onConfirmDelete}
        onReport={screen.onReportFrame}
        onBlock={screen.onBlockFrameOwner}
        blocking={screen.viewerBlocking}
        onCancelBlock={screen.onCancelBlock}
        onConfirmBlock={screen.onConfirmBlock}
      />
    </>
  );
};

/** A save or share under way: how far it has got. */
const progressLabel = (
  t: ReturnType<typeof useTranslation<"event">>["t"],
  progress: ReturnType<typeof useEventDetailScreen>["progress"],
) =>
  progress === null
    ? t("gallery.preparing")
    : progress.kind === "save"
      ? t("footer.saving", { done: progress.done, total: progress.total })
      : t("gallery.sharing", { done: progress.done, total: progress.total });

/** 08.6's body: who can make room depends on who's asking. */
const roomBody = (
  t: ReturnType<typeof useTranslation<"event">>["t"],
  fits: number,
  left: string,
  role: string,
  organizer: string | null,
) => {
  const none = fits === 0;
  if (role === "organizer")
    return none ? t("room.noneBodyOrganizer", { left }) : t("room.bodyOrganizer", { left, fits });
  if (organizer)
    return none
      ? t("room.noneBodyParticipant", { left, organizer })
      : t("room.bodyParticipant", { left, fits, organizer });
  return none
    ? t("room.noneBodyParticipantNoOrganizer", { left })
    : t("room.bodyParticipantNoOrganizer", { left, fits });
};

export default EventDetailScreen;
