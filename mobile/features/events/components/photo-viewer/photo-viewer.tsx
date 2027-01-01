import { useState, type ComponentProps } from "react";
import { PageModal } from "@/components/ui/page-modal";
import { useIsPhoneSheetOpen } from "@/lib/phone-sheet";
import { Platform, Text, View, FlatList, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { Avatar, DeletedAvatar } from "@/components/ui/avatar";
import { CloseButton } from "@/components/ui/top-bar";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { NoticeStrip } from "@/components/ui/notice";
import type { GalleryPhoto } from "../../lib/event-page";
import { GalleryDeleteDialog } from "../gallery-delete-dialog";
import { FilmGrain } from "@/components/ui/film-grain";
import { GalleryProgress, GalleryUnsaved } from "../gallery-controls";
import { BlockOwnerSheet } from "./block-owner-sheet";
import { PhotoMenu, photoMenuHasActions } from "./photo-menu";
import { PhotoPager } from "./photo-pager";
import { photoOwnerLabel, photoOwnerName } from "../../lib/photo-options";
import { formatEventMoment } from "../../lib/event-clock";
import { usePhotoViewer } from "./use-photo-viewer";
import { ViewerThumbnail } from "./viewer-thumbnail";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import type { RenewPhoto } from "./use-viewer-photo";
import type { PhotoResponseDto } from "../../types";

type Props = {
  frame: GalleryPhoto | null;
  frames: GalleryPhoto[];
  /** The event's: when a photo was added is told on its clock. */
  timeZone: string;
  canDelete: boolean;
  isOwn: boolean;
  busy: boolean;
  notice: string | null;
  progressLabel: string;
  /** Stops a running save or share. */
  onStop?: () => void;
  unsavedCount: number;
  onRetrySave: () => void;
  onDismissUnsaved: () => void;
  onClose: () => void;
  /** Renews the open frame's links. */
  onRetry: RenewPhoto;
  onSave: () => void;
  onShare: () => void;
  onDelete: () => void;
  onMove: (id: string) => void;
  onLoadMore: () => void;
  hasMore: boolean;
  deleteTargets: PhotoResponseDto[] | null;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  /** Report this frame (10.1). Runs once the viewer has closed, since the report opens over the roll. */
  onReport?: () => void;
  /** Ask to block the frame's owner (10.11). */
  onBlock?: () => void;
  /** Whose block is being confirmed over the viewer, if anyone's. */
  blocking: ComponentProps<typeof BlockOwnerSheet>["blocking"];
  onCancelBlock: () => void;
  onConfirmBlock: () => void;
};

/**
 * The photo can be taken away while its share sheet is open: deleted, or the
 * event closed. An iPhone would then leave the viewer standing, empty
 * (`overModals`). So it keeps what it showed, behind the share sheet, until
 * that has answered.
 */
const useLastWhileSharing = (props: Props): Props => {
  const isPhoneSheetOpen = useIsPhoneSheetOpen() && Platform.OS === "ios";
  const [last, setLast] = useState<Props | null>(null);
  const next = !isPhoneSheetOpen ? null : props.frame ? props : last;
  if (next !== last) setLast(next);
  return next ?? props;
};

/**
 * Chapter 09's viewer. Frames slide on the UI thread; the current frame and
 * one on each side load their originals, two on each side keep thumbnails.
 */
export const PhotoViewer = (given: Props) => {
  const props = useLastWhileSharing(given);
  const { frame, frames, busy, onReport, onBlock } = props;
  const { t } = useTranslation(["event", "report", "common"]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const stripStep = Math.floor(width / 5);
  const showMore = photoMenuHasActions({ canDelete: props.canDelete, onReport, onBlock });
  // A menu of one row is one tap too many: with nothing but Delete in it, Delete takes its place.
  const onlyDelete = showMore && !onReport && !onBlock;
  const index = frames.findIndex((item) => item.photo.id === frame?.photo.id);
  const moveTo = (page: number) => {
    const target = frames[page];
    if (target && target.photo.id !== frame?.photo.id) props.onMove(target.photo.id);
  };
  const {
    stripRef,
    pager,
    fadeMs,
    menuVisible,
    openMenu,
    closeMenu,
    fromMenu,
    onMenuClosed,
    closing,
    requestClose,
    closeThen,
    onDismiss,
  } = usePhotoViewer({
    index,
    count: frames.length,
    stripStep,
    width,
    onSelectPage: moveTo,
    frameId: frame?.photo.id ?? null,
    onClose: props.onClose,
    hasMore: props.hasMore,
    onLoadMore: props.onLoadMore,
  });
  const uploader = frame?.uploader;
  const name = photoOwnerName(t, frame);
  const time = frame ? formatEventMoment({ timezone: props.timeZone }, frame.photo.createdAt) : "";
  // Access changes clear the viewer immediately; ordinary closes retain its
  // contents until the native fade completes and invokes onDismiss.
  if (!frame) return null;
  const status = busy ? (
    <GalleryProgress label={props.progressLabel} onStop={props.onStop} />
  ) : props.notice ? (
    <View className="px-5 py-3">
      <NoticeStrip message={props.notice} />
    </View>
  ) : null;
  const unsaved = props.unsavedCount > 0 && !busy;
  return (
    <PageModal
      testID="photo-viewer-dialog"
      visible={!closing}
      animationType="fade"
      onRequestClose={requestClose}
      onDismiss={onDismiss}
      presentationStyle="fullScreen"
    >
      {/* Gestures inside a native modal need their own root. */}
      <GestureHandlerRootView
        testID="photo-viewer-content"
        className="flex-1"
        pointerEvents={given.frame ? "auto" : "none"}
      >
        <View className="flex-1 bg-viewer" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
          <View className="absolute inset-0">
            <FilmGrain />
          </View>
          <Animated.View style={pager.chromeStyle}>
            <View className="min-h-14 flex-row items-center gap-3 px-5 py-2">
              {uploader ? (
                <Avatar userId={uploader.userId} name={uploader.name} uri={uploader.avatarUrl} size="header" />
              ) : frame.deleted ? (
                <DeletedAvatar size="header" />
              ) : null}
              <View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={[name, uploader?.username ? `@${uploader.username}` : null, time]
                  .filter(Boolean)
                  .join(" · ")}
                accessibilityActions={[
                  { name: "decrement", label: t("gallery.previous") },
                  { name: "increment", label: t("gallery.next") },
                ]}
                onAccessibilityAction={({ nativeEvent }) => {
                  if (nativeEvent.actionName === "increment") moveTo(index + 1);
                  if (nativeEvent.actionName === "decrement") moveTo(index - 1);
                }}
                className="min-h-11 flex-1 justify-center gap-0.5"
              >
                {name ? (
                  <Text numberOfLines={1} className="font-sans-semibold text-name text-text">
                    {name}
                  </Text>
                ) : null}
                <EdgePrint>{time}</EdgePrint>
              </View>
              <CloseButton testID="photo-viewer-close" accessibilityLabel={t("viewer.close")} onPress={requestClose} />
            </View>
          </Animated.View>
          <View className="flex-1">
            <PhotoPager
              frame={frame}
              frames={frames}
              index={index}
              width={width}
              label={photoOwnerLabel(t, frame)}
              fadeMs={fadeMs}
              pager={pager}
              onRetry={props.onRetry}
            />
            {/* Progress and results sit over the photo instead of pushing it
                up: resizing the photo mid-save reloaded the original. */}
            {status || unsaved ? (
              <View
                testID="photo-viewer-status"
                className="bg-scrim"
                style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
              >
                {status}
                {unsaved ? (
                  <GalleryUnsaved
                    count={props.unsavedCount}
                    onRetry={props.onRetrySave}
                    onDismiss={props.onDismissUnsaved}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
          <Animated.View style={pager.chromeStyle}>
            {/* Thumbnail strip for jumping between frames in the viewer. */}
            <View testID="viewer-thumbnails" className="border-t border-b border-outline-soft bg-rebate py-3">
              <FlatList
                ref={stripRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                data={frames}
                keyExtractor={(item) => item.photo.id}
                extraData={frame?.photo.id}
                // Two screens of thumbnails either side, not the default ten: a photo
                // with no thumbnail loads its original, and the open photo
                // shouldn't queue behind a hundred of them.
                windowSize={5}
                style={{ flexGrow: 0 }}
                initialScrollIndex={Math.max(0, index - 2)}
                getItemLayout={(_, itemIndex) => ({
                  length: stripStep,
                  offset: stripStep * itemIndex,
                  index: itemIndex,
                })}
                onEndReached={props.onLoadMore}
                onEndReachedThreshold={0.5}
                renderItem={({ item }) => (
                  <ViewerThumbnail
                    frame={item}
                    selected={item.photo.id === frame?.photo.id}
                    step={stripStep}
                    onMove={props.onMove}
                  />
                )}
              />
            </View>
            <View className="flex-row items-center justify-between px-3 pb-footer pt-4">
              <Button
                title={t("common:actions.save")}
                accessibilityLabel={t("viewer.save")}
                variant="ghost"
                fullWidth={false}
                onPress={props.onSave}
                disabled={busy}
              />
              <Button
                title={t("viewer.shareAction")}
                accessibilityLabel={t("gallery.share")}
                variant="ghost"
                fullWidth={false}
                onPress={props.onShare}
                disabled={busy}
              />
              {showMore ? (
                <Button
                  title={onlyDelete ? t("viewer.deleteAction") : t("viewer.moreAction")}
                  accessibilityLabel={onlyDelete ? t("viewer.deleteOwn") : t("gallery.more")}
                  variant="ghost"
                  fullWidth={false}
                  onPress={onlyDelete ? props.onDelete : openMenu}
                  disabled={busy}
                />
              ) : null}
            </View>
          </Animated.View>
        </View>
      </GestureHandlerRootView>
      {showMore && !onlyDelete ? (
        <BottomSheet
          testID="photo-menu-dialog"
          visible={menuVisible && !!frame}
          onClose={closeMenu}
          onClosed={onMenuClosed}
          kind="action"
          accessibilityLabel={t("viewer.menuA11y")}
        >
          <PhotoMenu
            frame={frame}
            name={name}
            isOwn={props.isOwn}
            canDelete={props.canDelete}
            onDelete={() => fromMenu(props.onDelete)}
            onReport={onReport ? () => fromMenu(() => closeThen(onReport)) : undefined}
            onBlock={onBlock ? () => fromMenu(onBlock) : undefined}
          />
        </BottomSheet>
      ) : null}
      <BottomSheet
        visible={!!props.deleteTargets?.length}
        onClose={props.onCancelDelete}
        kind="confirm"
        accessibilityLabel={t("gallery.deleteTitle", { count: props.deleteTargets?.length ?? 0 })}
      >
        {props.deleteTargets?.length ? (
          <GalleryDeleteDialog
            count={props.deleteTargets.length}
            onCancel={props.onCancelDelete}
            onConfirm={props.onConfirmDelete}
          />
        ) : null}
      </BottomSheet>
      <BlockOwnerSheet blocking={props.blocking} onCancel={props.onCancelBlock} onConfirm={props.onConfirmBlock} />
    </PageModal>
  );
};
