import { GalleryProgress, GallerySelectionBar, GalleryUnsaved, SaveEventDialog } from "../components/gallery-controls";
import { GalleryDeleteDialog } from "../components/gallery-delete-dialog";
import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { PhotoTile } from "@/components/ui/photo-tile";
import { Display } from "@/components/ui/display";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { IconButton } from "@/components/ui/icon-button";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { DialogCard } from "@/components/ui/dialog-card";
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
import { PhotoViewer } from "../components/photo-viewer/photo-viewer";
import { GalleryFiltersSheet } from "../components/gallery-filters-sheet";
import { GallerySectionHeader } from "../components/gallery-section-header";
import { EventPeopleRow } from "../components/event-people-row";
import { EventStatsBar } from "../components/event-stats-bar";
import { EventHeader } from "../components/event-header";
import { EventFooter, type FooterAction, type EventFooterProps } from "../components/event-footer";
import { DeleteEventDialog } from "../components/delete-event-dialog";
import { LeaveEventDialog } from "../components/leave-event-dialog";
import { NeedOrganizerDialog } from "../components/need-organizer-dialog";
import { EventMenu } from "../components/event-menu";
import { EventNotice } from "../components/event-notice";
import { EventOpened } from "../components/event-opened";
import { ROLE_KEY } from "../components/event-people-list";
import { PersonMenu } from "../components/person-menu";
import { RemovePersonDialog } from "../components/remove-person-dialog";
import { BlockDialog } from "@/features/moderation/components/block-dialog";
import { UploadStatusLine } from "../components/upload-status-line";
import { UnexposedRoll } from "../components/unexposed-roll";
import { useEventDetailScreen } from "../hooks/use-event-detail-screen";
import { closedOn } from "../lib/invite-status";
import { peopleRow } from "../lib/people-row";
import {
  bandStock,
  bandTime,
  photoSeed,
  organizerName,
  storagePair,
  type Duration,
  type GalleryPhoto,
} from "../lib/event-page";
import { photoPreview } from "../lib/photo-preview";
import { eventPhotoCount } from "../lib/events";
import type { UploadingPhoto } from "../lib/upload-queue-view";
import { formatEventStorage, formatStorageBytes } from "../utils";

// Room under the sheet so the last row clears the shutter.
const FOOT_SPACE = 190;

/** A frame on the sheet: one on the roll, or one still uploading from the queue. */
type SheetItem = { kind: "photo"; frame: GalleryPhoto } | { kind: "uploading"; frame: UploadingPhoto };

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
  const count = eventPhotoCount(frames.length, event.photoCount);

  if (screen.openedVisible) {
    const opens = formatDate(event.galleryOpensAt);
    return (
      <EventOpened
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
            <IconButton testID="event-menu-button" accessibilityLabel={t("menu")} onPress={screen.onOpenMenu}>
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
              {item.accessLevel === "ORGANIZER" ? <EdgePrint>{t("common:roles.organizer")}</EdgePrint> : null}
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
  const stock = bandStock(stage);
  const used = formatStorageBytes(Number(event.usage.storageBytes));

  const stockText =
    stock.kind === "hidden" ? (
      t("band.hidden")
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

  const timeText =
    time.kind === "opensIn" ? (
      <Trans t={t} i18nKey="band.opensIn" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : time.kind === "left" ? (
      <Trans t={t} i18nKey="band.left" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : (
      t(`band.${time.kind}`)
    );

  const sub =
    event.galleryClosesAt && event.galleryWindowDays
      ? t("sub.schedule", {
          range: formatDateRange(event.galleryOpensAt, event.galleryClosesAt),
          duration: t("duration.days", { count: event.galleryWindowDays }),
        })
      : t("sub.scheduleOpenEnded", { when: formatDate(event.galleryOpensAt) });

  const save: FooterAction = {
    title:
      screen.progress?.kind === "save"
        ? t("footer.saving", { done: screen.progress.done, total: screen.progress.total })
        : t("footer.saveAll"),
    accessibilityLabel: t("footer.saveAllLabel"),
    onPress: screen.onSaveAll,
    disabled: count === 0 || screen.busy !== null,
  };
  const invite: FooterAction = {
    title: t("footer.invite"),
    accessibilityLabel: t("footer.inviteLabel"),
    onPress: screen.onOpenInvite,
  };
  const moreRoom: FooterAction = {
    title: t("footer.moreRoom"),
    accessibilityLabel: t("footer.moreRoomLabel"),
    onPress: screen.onOpenSettings,
  };

  const footer: EventFooterProps = (() => {
    // People lives on the band for every role. Organizers get Invite (or More room when full) on the right.
    const organizerRight = role === "organizer" ? invite : undefined;
    switch (stage) {
      case "upcoming":
        // Viewers never add photos, so there is nothing to lock. People is on the band.
        if (role === "viewer") return { kind: "none" };
        return {
          kind: "locked",
          // Subtitle / band already say when it opens; keep the date only for a11y.
          accessibilityLabel: t("footer.lockedLabel", { when: formatDate(event.galleryOpensAt) }),
          right: organizerRight,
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
        if (role === "viewer") return { kind: "viewer", save };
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
            right: role === "organizer" ? moreRoom : undefined,
          };
        }
        return {
          kind: "shutter",
          addPhotosLabel: screen.preparing ? t("footer.preparing") : t("footer.addPhotos"),
          progress: screen.preparing ? t("footer.preparing") : undefined,
          busy: screen.preparing,
          onAddPhotos: screen.onAddPhotos,
          save,
          right: organizerRight,
          circled: (stage === "empty" || lastDay) && !screen.preparing,
          note: stage === "empty" && !screen.preparing ? t("footer.firstShot") : undefined,
        };
    }
  })();

  const showsSheet = stage === "open" || stage === "underReview";

  const crowd = peopleRow(participants, screen.currentUserId);
  const [first, second] = crowd.named;
  const crowdNames =
    crowd.named.length === 0
      ? undefined
      : crowd.rest > 0
        ? t("band.namesMore", { first, second, count: crowd.rest })
        : t(second ? "band.namesTwo" : "band.namesOne", { first, second });

  const header = (
    <View>
      <EventHeader
        eventId={event.id}
        uri={stage === "suspended" ? null : event.coverUrl}
        title={event.title}
        sub={sub}
        dim={stage === "upcoming"}
      />
      <EventStatsBar stock={stockText} time={timeText} circleTime={lastDay} circleStock={screen.isFull} />
      <EventPeopleRow
        faces={crowd.faces}
        count={<Trans t={t} i18nKey="band.people" values={{ count: event.usage.members }} components={{ value }} />}
        names={crowdNames}
        accessibilityLabel={[t("band.peopleLabel", { count: event.usage.members }), crowdNames]
          .filter(Boolean)
          .join(", ")}
        onPress={screen.selecting ? undefined : screen.onOpenPeople}
      />
      {stage === "underReview" ? <EventNotice edge={t("notice.reviewEdge")} body={t("notice.reviewBody")} /> : null}
      {stage === "suspended" ? (
        <EventNotice
          pencil
          edge={t("notice.suspendedEdge")}
          body={t("notice.suspendedBody")}
          more={{ title: t("notice.whatThisMeans"), onPress: screen.onOpenRules }}
        />
      ) : null}
      {stage === "suspended" ? <UnexposedRoll strips={2} /> : null}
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

  const frameBy = (frame: GalleryPhoto) => frame.by ?? (frame.deleted ? t("photo.deletedAccount") : null);
  const frameLabel = (frame: GalleryPhoto) => {
    const by = frameBy(frame);
    const label = by
      ? t("photo.labelBy", { number: frame.number, name: by })
      : t("photo.label", { number: frame.number });
    return frame.isNew ? t("photo.new", { label }) : label;
  };

  const renderFrame = ({ item }: { item: SheetItem }) => (
    <View className="w-1/3 p-0.5">
      {item.kind === "photo" ? (
        <PhotoTile
          testID="gallery-photo"
          {...photoPreview(item.frame.photo)}
          placeholderUri={screen.localFileFor(item.frame.photo.id)}
          onPreviewReady={() => screen.onPreviewReady(item.frame.photo.id)}
          number={item.frame.number}
          isNew={item.frame.isNew}
          ringSeed={photoSeed(item.frame.photo.id)}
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
        <PhotoTile
          testID="gallery-photo-uploading"
          uri={item.frame.item.uri}
          number={item.frame.number}
          develop={item.frame.develop}
          crossed={item.frame.crossed}
          accessibilityLabel={
            item.frame.crossed
              ? t("queue.photoFailed", { number: item.frame.number })
              : t("queue.photoUploading", { number: item.frame.number })
          }
          onPress={screen.onOpenUploads}
        />
      )}
    </View>
  );

  const sheetItems: SheetItem[] = showsSheet
    ? [
        ...screen.uploading.map((frame) => ({ kind: "uploading" as const, frame })),
        ...frames.map((frame) => ({ kind: "photo" as const, frame })),
      ]
    : [];

  // 08.2 / 08.4: one line over the shutter while the queue has something to say.
  const uploadsNeedAttention =
    screen.queue.retryable + screen.queue.noRoom + screen.queue.closed + screen.queue.rejected > 0;
  const uploadStatusLine = (() => {
    const queue = screen.queue;
    const open: FooterAction = {
      title: t("queue.line.open"),
      accessibilityLabel: t(uploadsNeedAttention ? "queue.line.openFailedLabel" : "queue.line.openLabel"),
      onPress: screen.onOpenUploads,
    };
    if (queue.inFlight > 0 && screen.queueOffline) {
      // Picked without a connection: they wait in the queue and go once it's back.
      return { text: t("queue.line.waitingOffline", { count: queue.inFlight }), action: open };
    }
    if (queue.inFlight > 0) {
      // Files that didn't take aren't uploading: they count in their own line once these finish.
      const total = queue.inFlight + queue.uploaded;
      return {
        text: t("queue.line.uploading", { current: Math.min(queue.uploaded + 1, total), total }),
        action: open,
      };
    }
    if (queue.retryable > 0) {
      return {
        text:
          queue.offline === queue.retryable
            ? t("queue.line.offline", { count: queue.retryable })
            : t("queue.line.didntTake", { count: queue.retryable }),
        action: open,
      };
    }
    if (queue.noRoom > 0) return { text: t("queue.line.noRoom", { count: queue.noRoom }), action: open };
    if (queue.closed > 0) return { text: t("queue.line.closed", { count: queue.closed }), action: open };
    if (queue.rejected > 0) return { text: t("queue.line.cantAdd", { count: queue.rejected }), action: open };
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
        testID="event-gallery"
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
                {/* Retrying only helps when the filtered fetch failed; an empty match stays empty. */}
                {screen.galleryError ? (
                  <View className="flex-1">
                    <Button title={t("common:actions.retry")} variant="secondary" onPress={screen.onRefresh} />
                  </View>
                ) : null}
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
              <Button title={t("common:actions.retry")} onPress={screen.onRefresh} />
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
                title={t("common:actions.cancel")}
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
            <IconButton testID="event-menu-button" accessibilityLabel={t("menu")} onPress={screen.onOpenMenu}>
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
        <EventFooter {...footer} bottomInset={insets.bottom} status={galleryStatus} />
      )}

      {!screen.selecting && uploadStatusLine && (!screen.notice || uploadsNeedAttention) ? (
        <View className="absolute left-0 right-0" style={{ bottom: insets.bottom + FOOT_SPACE - 52 }}>
          <UploadStatusLine
            text={uploadStatusLine.text}
            action={uploadStatusLine.action}
            needsAttention={uploadsNeedAttention}
          />
        </View>
      ) : null}

      {screen.notice && !screen.openFrame ? (
        <Notice
          message={screen.notice}
          style={{ bottom: insets.bottom + FOOT_SPACE + (uploadStatusLine && uploadsNeedAttention ? 4 : -40) }}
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

/** Everything that opens over the roll: the menu, people, slips, the invite, a frame. */
const Sheets = ({ screen }: { screen: ReturnType<typeof useEventDetailScreen> }) => {
  const { t } = useTranslation(["event", "report", "common"]);
  const { event, role } = screen;
  if (!event) return null;

  const organizer = organizerName(event, screen.participants);
  const closed = screen.closedWhileSending;
  const room = screen.roomCheck;
  const sheet = screen.sheet;
  const isAction = sheet === "menu" || sheet === "person";
  const dismissible = !(
    (sheet === "block" && screen.rollBlocking?.busy) ||
    (sheet === "leave" && screen.isLeaving) ||
    (sheet === "remove" && screen.isRemoving) ||
    (sheet === "deleteEvent" && screen.deleteEventDialog.isDeleting)
  );
  const accessibilityLabel =
    sheet === "person"
      ? screen.person?.name || t("people.unknown")
      : sheet === "closedSending"
        ? t("closedSending.title", { count: screen.queue.closed })
        : sheet === "deleteEvent"
          ? t("settings.deleteEvent.title")
          : sheet === "block"
            ? t("report:block.title")
            : sheet === "leave"
              ? t("leave.title", { title: event.title })
              : sheet === "needOrganizer"
                ? t("leave.needOrganizer.title")
                : sheet === "room" && room
                  ? room.fits.length > 0
                    ? t("room.title", { fits: room.fits.length, wanted: room.wanted })
                    : t("room.noneTitle")
                  : sheet === "remove" && screen.removing
                    ? t("remove.title", { name: (screen.removing.name || t("people.unknown")).split(" ")[0] })
                    : t("menuSheet.a11y");

  const sheetProps = {
    testID: "event-dialog",
    visible: sheet !== null,
    onClose: screen.onCloseSheet,
    onClosed: screen.onSheetClosed,
    dismissible,
    accessibilityLabel,
  };

  return (
    <>
      {isAction ? (
        <BottomSheet key="event-dialog" {...sheetProps} kind="action">
          {sheet === "menu" ? (
            <EventMenu
              role={role}
              canOpenSettings={role === "organizer" && event.status !== "SUSPENDED"}
              canCut={role === "organizer" && event.galleryState !== "CLOSED"}
              canDelete={screen.canDeleteEvent}
              canLeave={screen.canLeave}
              reports={
                screen.canReviewReports ? { toCheck: screen.reportsToCheck, onOpen: screen.onOpenReports } : undefined
              }
              peopleOnScreen={screen.stage !== "closed"}
              onOpenPeopleList={screen.onOpenPeople}
              onOpenSettings={screen.onOpenSettings}
              onCut={screen.onCut}
              onDelete={screen.onDeleteEvent}
              onReportEvent={screen.onReportEvent}
              onLeave={screen.onLeave}
            />
          ) : null}

          {sheet === "person" && screen.person ? (
            <PersonMenu
              person={screen.person}
              roleLabel={t(ROLE_KEY[screen.person.accessLevel])}
              onReport={screen.onReportPerson}
              onBlock={screen.onBlockPerson}
              onUnblock={screen.onUnblockPerson}
              onRemove={screen.canRemovePerson ? screen.onRemovePerson : undefined}
            />
          ) : null}
        </BottomSheet>
      ) : (
        <BottomSheet key="event-dialog" {...sheetProps} kind="confirm">
          {sheet === "closedSending" && closed ? (
            <DialogCard
              edge={t("closedSending.edge", {
                when: formatDate(event.galleryState === "CLOSED" ? closedOn(event) : closed.at),
              })}
              title={t("closedSending.title", { count: screen.queue.closed })}
              body={closed.landed > 0 ? t("closedSending.body", { count: closed.landed }) : t("closedSending.bodyNone")}
            >
              <Button title={t("closedSending.ok")} mark="✓" onPress={screen.onDismissClosed} />
            </DialogCard>
          ) : null}

          {sheet === "deleteEvent" ? (
            <DeleteEventDialog {...screen.deleteEventDialog} onKeep={screen.onCloseSheet} />
          ) : null}

          {sheet === "block" && screen.rollBlocking ? (
            <BlockDialog
              name={screen.rollBlocking.name}
              busy={screen.rollBlocking.busy}
              error={screen.rollBlocking.error}
              onConfirm={screen.onConfirmBlock}
              onCancel={screen.onCancelBlock}
            />
          ) : null}

          {sheet === "leave" ? (
            <LeaveEventDialog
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

          {sheet === "needOrganizer" ? (
            <NeedOrganizerDialog onOpenPeople={screen.onOpenPeople} onStay={screen.onCloseSheet} />
          ) : null}

          {sheet === "room" && room ? (
            <DialogCard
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
            </DialogCard>
          ) : null}

          {sheet === "remove" && screen.removing ? (
            <RemovePersonDialog
              name={screen.removing.name || t("people.unknown")}
              frameCount={screen.removing.photoCount}
              busy={screen.isRemoving}
              onConfirm={screen.onConfirmRemove}
              onCancel={screen.onBackToPeople}
            />
          ) : null}
        </BottomSheet>
      )}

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

      <BottomSheet
        testID="save-event-dialog"
        visible={screen.saveAllPhotos !== null}
        onClose={screen.onCloseSaveAll}
        onClosed={screen.onSaveSheetClosed}
        kind="confirm"
        accessibilityLabel={t("gallery.saveTitle", { count: screen.saveCount })}
      >
        <SaveEventDialog
          count={screen.saveCount}
          ownCount={screen.ownPhotoCount}
          includeMine={screen.includeMine}
          onToggle={screen.onToggleIncludeMine}
          onCancel={screen.onCloseSaveAll}
          onSave={screen.onConfirmSaveAll}
        />
      </BottomSheet>
      {!screen.openFrame ? (
        <BottomSheet
          visible={!!screen.deleteTargets?.length}
          onClose={screen.onCancelDelete}
          kind="confirm"
          accessibilityLabel={t("gallery.deleteTitle", { count: screen.deleteTargets?.length ?? 0 })}
          dismissible={screen.busy !== "delete"}
        >
          {screen.deleteTargets?.length ? (
            <GalleryDeleteDialog
              count={screen.deleteTargets.length}
              busy={screen.busy === "delete"}
              onCancel={screen.onCancelDelete}
              onConfirm={screen.onConfirmDelete}
            />
          ) : null}
        </BottomSheet>
      ) : null}
      <PhotoViewer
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
