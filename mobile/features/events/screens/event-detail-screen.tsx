import { GalleryProgress, GallerySelectionBar, GalleryUnsaved, SaveEventDialog } from "../components/gallery-controls";
import { GalleryDeleteDialog } from "../components/gallery-delete-dialog";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilmGrain } from "@/components/ui/film-grain";
import { Notice } from "@/components/ui/notice";
import { RefreshControl } from "@/components/ui/refresh-control";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { MaxTextScale } from "@/constants/text-scale";
import { useScreenReader } from "@/hooks/use-screen-reader";
import { useDeferredValue, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NotesAsk } from "@/features/notifications/components/notes-ask";
import { BlockOwnerSheet } from "../components/photo-viewer/block-owner-sheet";
import { PhotoViewer } from "../components/photo-viewer/photo-viewer";
import { GallerySectionHeader } from "../components/gallery-section-header";
import { GalleryGrid, type GridItem } from "../components/gallery-grid";
import { HoldPreview } from "../components/hold-preview/hold-preview";
import { GalleryWaiting } from "../components/gallery-waiting";
import { ClosedEvent } from "../components/closed-event";
import { EventDialog } from "../components/event-dialog";
import { EventMenuButton } from "../components/event-menu-button";
import { EventPageFooter } from "../components/event-page-footer";
import { EventPageHeader } from "../components/event-page-header";
import { EventUploadStatus } from "../components/event-upload-status";
import { GalleryFilter } from "../components/gallery-filter";
import { eventLoadFailed } from "../lib/event-load-failed";
import { hasEnded } from "../lib/invite-status";
import { useEventDetailScreen } from "../hooks/use-event-detail-screen";
import { organizerName } from "../lib/event-page";
import { eventPhotoCount } from "../lib/events";
import { uploadsNeedAttention } from "../lib/upload-queue-view";

// Room under the sheet so the last row clears the shutter.
const FOOT_SPACE = 190;
// Clearance above the Leave button on a closed event, and extra lift when stacked over an arrival note.
const CLOSED_NOTE_BOTTOM = 88;
const CLOSED_NOTE_STACK_OFFSET = 64;

/** A round button over the cover, darkened so it reads on any photo. */
const CoverButton = ({ children }: { children: ReactNode }) => (
  <View className="rounded-full bg-scrim">{children}</View>
);

type Screen = ReturnType<typeof useEventDetailScreen>;

const EventDetailScreen = () => {
  const screen = useEventDetailScreen();
  return (
    <>
      <EventPage screen={screen} />
      {/* Outside the page, which is replaced as a whole when the event closes or is refused. */}
      <OpenPhoto screen={screen} />
    </>
  );
};

const EventPage = ({ screen }: { screen: Screen }) => {
  const { t } = useTranslation(["event", "common"]);
  const insets = useSafeAreaInsets();
  const { event, frames, role, stage } = screen;
  // Every tile drops its spoken "how to select" hint while selecting, which only a
  // screen reader says. It can follow a moment later: the bars answer first.
  const screenReader = useScreenReader();
  const hidesSelectHints = useDeferredValue(screen.selecting && screenReader);

  if (screen.loadFailure) {
    return (
      <ScreenState
        {...eventLoadFailed({
          failure: screen.loadFailure,
          title: t("loadFailed"),
          onRetry: screen.onRetryLoad,
          retrying: screen.retryingLoad,
          onBack: screen.onBack,
        })}
      />
    );
  }

  if (!event) return <ScreenState state="loading" onBack={screen.onBack} />;

  const count = eventPhotoCount(frames.length, event.photoCount);

  // Closed: the photos are gone; the event and its people stay.
  if (stage === "closed") {
    return (
      <SafeAreaView className="flex-1 bg-ground">
        <ClosedEvent
          event={event}
          people={screen.participants}
          closedJustNow={screen.closedJustNow}
          reportsToCheck={screen.reportsToCheck}
          refreshing={screen.refreshing}
          onRefresh={screen.onRefresh}
          onBack={screen.onBack}
          onOpenMenu={screen.onOpenMenu}
          onOpenPeople={screen.onOpenPeople}
          onLeave={screen.canLeave ? screen.onLeave : undefined}
        />
        {/* Both notes sit over the Leave button, above the bottom safe area. */}
        {screen.arrivalNote ? (
          <Notice message={screen.arrivalNote} style={{ bottom: insets.bottom + CLOSED_NOTE_BOTTOM }} />
        ) : null}
        {/* A failed Leave, or someone who was taken off the roll. */}
        {screen.notice ? (
          <Notice
            message={screen.notice}
            style={{
              bottom: insets.bottom + CLOSED_NOTE_BOTTOM + (screen.arrivalNote ? CLOSED_NOTE_STACK_OFFSET : 0),
            }}
          />
        ) : null}
        <Sheets screen={screen} />
        <NotesAsk {...screen.notesAsk} />
        <FilmGrain />
      </SafeAreaView>
    );
  }

  const showsSheet = stage === "open" || stage === "underReview";
  const filterFailed = screen.filterActive && screen.galleryFailure !== null;

  const sheetItems: GridItem[] = showsSheet
    ? [
        ...screen.uploading.map((frame) => ({ kind: "uploading" as const, frame })),
        ...frames.map((frame) => ({ kind: "photo" as const, frame })),
      ]
    : [];

  const { queue } = screen;
  const uploadsStopped = uploadsNeedAttention(queue);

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
      <View
        className="flex-1"
        // Always a native view: otherwise it only becomes one while a photo is held, and the whole page is moved into it.
        collapsable={false}
        // Out of reach of a screen reader while a photo is held above it.
        importantForAccessibility={screen.held ? "no-hide-descendants" : "auto"}
      >
        <GalleryGrid
          eventId={event.id}
          items={sheetItems}
          selectedIds={screen.selectedIds}
          hidesSelectHints={hidesSelectHints}
          localFileFor={screen.localFileFor}
          onOpen={screen.onOpenFrame}
          rights={screen.rights}
          givesWay={screen.givesWay}
          onHold={screen.onHoldFrame}
          onOption={screen.onPhotoOption}
          scrollEnabled={!screen.held}
          onPreviewReady={screen.onPreviewReady}
          onOpenUploads={screen.onOpenUploads}
          // Selection only swaps overlay controls; keep the content height and scroll position unchanged.
          header={
            <EventPageHeader
              event={event}
              people={screen.participants}
              stage={stage}
              now={screen.now}
              isFull={screen.isFull}
              onPeople={screen.selecting ? undefined : screen.onOpenPeople}
              onOpenRules={screen.onOpenRules}
            >
              {stage === "empty" || showsSheet ? (
                <GallerySectionHeader
                  count={filterFailed ? null : screen.galleryCount}
                  counting={screen.filtering}
                  filterActive={screen.filterActive}
                  showFilter={count > 0}
                  onFilterPress={screen.onOpenFilters}
                  // Whoever sees a photo can save and share it, so there is always something to select it for.
                  onSelectPress={frames.length > 0 ? screen.onStartSelection : undefined}
                  selecting={screen.selecting}
                  selectDisabled={!screen.canSelect}
                />
              ) : null}
            </EventPageHeader>
          }
          empty={
            screen.photosWaiting && showsSheet ? (
              <GalleryWaiting count={screen.galleryCount} />
            ) : screen.filterEmpty ? (
              <View className="px-5 py-8">
                <Text className="font-sans text-body text-text">{t("gallery.filter.emptyTitle")}</Text>
                <Text className="mt-1 font-sans text-body text-text-2">{t("gallery.filter.emptyBody")}</Text>
                <View className="mt-6 flex-row gap-3">
                  <View className="flex-1">
                    <Button title={t("gallery.filter.clear")} variant="secondary" onPress={screen.onClearFilters} />
                  </View>
                  {/* Retrying only helps when a refresh failed; an empty match stays empty. */}
                  {screen.galleryError ? (
                    <View className="flex-1">
                      <Button
                        title={t("common:actions.retry")}
                        variant="secondary"
                        isLoading={screen.retryingGallery}
                        onPress={screen.onRetryGallery}
                      />
                    </View>
                  ) : null}
                </View>
              </View>
            ) : stage === "empty" && role === "viewer" && !hasEnded(event) ? (
              <View className="px-5 py-8">
                <Text className="font-sans text-body text-text">{t("gallery.emptyViewer.title")}</Text>
                <Text className="mt-1 font-sans text-body text-text-2">{t("gallery.emptyViewer.body")}</Text>
              </View>
            ) : null
          }
          onEndReached={screen.onEndReached}
          footer={
            screen.loadingMore ? (
              <Spinner label={t("common:actions.loading")} />
            ) : screen.galleryFailure ? (
              <View className="gap-3 px-5">
                <ScreenState
                  inline
                  state="error"
                  message={filterFailed ? t("gallery.loadFailed") : screen.galleryFailure.message}
                  offline={screen.galleryFailure.offline}
                  onRetry={screen.onRetryGallery}
                  retrying={screen.retryingGallery}
                />
                {filterFailed ? (
                  <Button title={t("gallery.filter.clear")} variant="ghost" onPress={screen.onClearFilters} />
                ) : null}
              </View>
            ) : screen.morePhotos === "offline" ? (
              <Text className="px-5 font-sans text-body text-text-2">{t("gallery.moreOffline")}</Text>
            ) : screen.galleryError && !screen.filterEmpty ? (
              <View className="px-5">
                <ScreenState
                  inline
                  state="error"
                  message={t(screen.morePhotos === "failed" ? "gallery.moreFailed" : "gallery.refreshFailed")}
                  onRetry={screen.onRetryGallery}
                  retrying={screen.retryingGallery}
                />
              </View>
            ) : null
          }
          bottomSpace={FOOT_SPACE + insets.bottom}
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
              title={
                screen.selectedCount === 0
                  ? t("gallery.selectPhotos")
                  : t("gallery.selected", { count: screen.selectedCount })
              }
              left={
                <Button
                  title={t("common:actions.cancel")}
                  fullWidth={false}
                  variant="ghost"
                  className="-ml-2"
                  maxFontSizeMultiplier={MaxTextScale.bar}
                  onPress={screen.onCancelSelection}
                  disabled={!!screen.busy}
                />
              }
              right={
                <Button
                  title={t("gallery.all")}
                  fullWidth={false}
                  variant="ghost"
                  className="-mr-2"
                  maxFontSizeMultiplier={MaxTextScale.bar}
                  // The word is short: this keeps 44 points for a finger, up and down as in every text button.
                  hitSlop={{ top: 3, bottom: 3, left: 8 }}
                  onPress={screen.onSelectAll}
                  disabled={!!screen.busy}
                />
              }
            />
          </View>
        ) : (
          <View className="absolute left-0 right-0 flex-row justify-between px-5" style={{ top: insets.top + 7 }}>
            <CoverButton>
              <BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />
            </CoverButton>
            <CoverButton>
              <EventMenuButton toCheck={screen.reportsToCheck} onPress={screen.onOpenMenu} />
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
          <EventPageFooter
            event={event}
            role={role}
            stage={stage}
            isFull={screen.isFull}
            preparing={screen.preparing}
            canSave={count > 0}
            busy={screen.busy !== null}
            progress={screen.progress}
            status={galleryStatus}
            bottomInset={insets.bottom}
            onSaveAll={screen.onSaveAll}
            onAddPhotos={screen.onAddPhotos}
            onOpenInvite={screen.onOpenInvite}
            onCut={screen.onCut}
            onFreeUpSpace={screen.onFreeUpSpace}
            onShowFull={screen.onShowFull}
            onShowOnHold={screen.onShowOnHold}
          />
        )}

        {!screen.selecting && (!screen.notice || uploadsStopped) ? (
          <EventUploadStatus
            queue={queue}
            offline={screen.queueOffline}
            ended={hasEnded(event)}
            bottom={insets.bottom + FOOT_SPACE - 52}
            onOpen={screen.onOpenUploads}
          />
        ) : null}

        {screen.notice && !screen.openFrame ? (
          <Notice message={screen.notice} style={{ bottom: insets.bottom + FOOT_SPACE + (uploadsStopped ? 4 : -40) }} />
        ) : null}

        {screen.arrivalNote ? (
          // At the foot of the roll, over the controls, as drawn (06.7).
          <Notice message={screen.arrivalNote} style={{ bottom: insets.bottom + FOOT_SPACE - 40 }} />
        ) : null}

        <FilmGrain />
      </View>
      {screen.held ? (
        <HoldPreview
          key={screen.held.frame.photo.id}
          {...screen.held}
          placeholderUri={screen.localFileFor(screen.held.frame.photo.id)}
          rights={screen.rights}
          onOpen={screen.onOpenFrame}
          onOption={screen.onPhotoOption}
          onClosed={screen.onCloseHeld}
        />
      ) : null}
      <Sheets screen={screen} />
      <NotesAsk {...screen.notesAsk} />
    </View>
  );
};

/** Everything that opens over the roll: the menu, people, slips, the invite. */
const Sheets = ({ screen }: { screen: Screen }) => {
  const { t } = useTranslation("event");
  const { event, role } = screen;
  if (!event) return null;

  const closed = screen.closedWhileSending;

  return (
    <>
      <EventDialog
        sheet={screen.sheet}
        event={event}
        role={role}
        organizer={organizerName(event, screen.participants)}
        menu={{
          canDelete: screen.canDeleteEvent,
          deleteWaits: screen.deleteWaits,
          canLeave: screen.canLeave && screen.stage !== "closed",
          reports: screen.canReviewReports
            ? { toCheck: screen.reportsToCheck, onOpen: screen.onOpenReports }
            : undefined,
          peopleOnScreen: screen.stage !== "closed",
          onOpenSettings: screen.onOpenSettings,
          onCut: screen.onCut,
          onDelete: screen.onDeleteEvent,
          onReportEvent: screen.onReportEvent,
          onLeave: screen.onLeave,
        }}
        leave={{
          photoCount: screen.leavePhotoCount,
          invite: screen.leaveInvite,
          countsAsYours: screen.leaveCountsAsYours,
          photos: screen.leavePhotos,
          error: screen.leaveError,
          isLeaving: screen.isLeaving,
          onChoose: screen.onChooseLeavePhotos,
          onConfirm: screen.onConfirmLeave,
        }}
        deleteEvent={screen.deleteEventDialog}
        room={screen.roomCheck}
        closedSending={closed && { count: screen.queue.closed, at: closed.at, landed: closed.landed }}
        onOpenPeople={screen.onOpenPeople}
        onSelectToFreeUp={screen.onSelectToFreeUp}
        onSendWhatFits={screen.onSendWhatFits}
        onPickAgain={screen.onPickAgain}
        onDismissClosed={screen.onDismissClosed}
        onClose={screen.onCloseSheet}
        onClosed={screen.onSheetClosed}
      />

      <GalleryFilter
        visible={screen.filtersOpen}
        applied={screen.appliedFilters}
        participants={screen.participants}
        currentUserId={screen.currentUserId}
        galleryOpensAt={event.galleryOpensAt}
        timezone={event.timezone}
        onClose={screen.onCloseFilters}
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
        >
          {screen.deleteTargets?.length ? (
            <GalleryDeleteDialog
              count={screen.deleteTargets.length}
              othersStay={screen.othersStay}
              onCancel={screen.onCancelDelete}
              onConfirm={screen.onConfirmDelete}
            />
          ) : null}
        </BottomSheet>
      ) : null}
      {!screen.openFrame ? (
        <BlockOwnerSheet blocking={screen.blocking} onCancel={screen.onCancelBlock} onConfirm={screen.onConfirmBlock} />
      ) : null}
    </>
  );
};

const OpenPhoto = ({ screen }: { screen: Screen }) => {
  const { t } = useTranslation("event");
  return (
    <PhotoViewer
      frame={screen.openFrame}
      frames={screen.frames}
      timeZone={screen.event?.timezone ?? ""}
      canDelete={!!screen.openFrameActions?.canDelete}
      isOwn={!!screen.openFrameActions?.isOwn}
      busy={!!screen.busy}
      progressLabel={progressLabel(t, screen.progress)}
      onStop={screen.progress ? screen.onStopExport : undefined}
      notice={screen.notice}
      unsavedCount={screen.unsavedCount}
      onRetrySave={screen.onRetrySave}
      onDismissUnsaved={screen.onDismissUnsaved}
      onClose={screen.onCloseFrame}
      onRetry={screen.onRetryFrame}
      onSave={screen.onSaveOpenFrame}
      onShare={screen.onShareOpenFrame}
      onDelete={screen.onDeleteOpenFrame}
      onMove={screen.onMoveFrame}
      onLoadMore={screen.loadMore}
      hasMore={screen.hasMore}
      deleteTargets={screen.openFrame ? screen.deleteTargets : null}
      onCancelDelete={screen.onCancelDelete}
      onConfirmDelete={screen.onConfirmDelete}
      onReport={screen.onReportFrame}
      onBlock={screen.onBlockFrameOwner}
      blocking={screen.blocking}
      onCancelBlock={screen.onCancelBlock}
      onConfirmBlock={screen.onConfirmBlock}
    />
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

export default EventDetailScreen;
