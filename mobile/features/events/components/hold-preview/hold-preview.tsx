import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { BottomFade } from "@/components/ui/bottom-fade";
import { MenuAction } from "@/components/ui/menu-action";
import { Photo } from "@/components/ui/photo";
import { gaveUpOnImage, RetryingPhoto } from "@/components/ui/retrying-photo";
import { colorTokens } from "@/theme/tokens";
import type { GalleryPhoto } from "../../lib/event-page";
import type { HeldTile } from "../../lib/hold-preview";
import { photoOptionRows, photoOwnerName, type PhotoOption, type PhotoRights } from "../../lib/photo-options";
import { displayCacheKey, photoPreview, thumbnailCacheKey } from "../../lib/photo-preview";
import type { PhotoResponseDto } from "../../types";
import { PageBlur } from "./page-blur";
import { useHoldPreview } from "./use-hold-preview";

type Props = {
  frame: GalleryPhoto;
  tile: HeldTile;
  /** The local file of a photo just added from this phone. */
  placeholderUri?: string;
  rights: PhotoRights;
  /** What is behind it, to blur. */
  page: RefObject<View | null>;
  /** Tapped: opens the photo itself. */
  onOpen: (frame: GalleryPhoto) => void;
  /** Runs once the preview has gone. */
  onOption: (option: PhotoOption, frame: GalleryPhoto) => void;
  onClosed: () => void;
};

/** The photo's screen-sized copy, unless it has none. Its original is several megabytes: that is for the viewer. */
const copyOf = ({ id, displayUrl }: PhotoResponseDto) =>
  displayUrl && !gaveUpOnImage(thumbnailCacheKey(id)) && !gaveUpOnImage(displayCacheKey(id))
    ? { uri: displayUrl, cacheKey: displayCacheKey(id) }
    : null;

/**
 * A photo held in the grid, whole and above the page, with what can be done
 * with it right under it. It stays when the finger lets go. The finger that
 * held it still belongs to its tile, so it can't press an option on its way up.
 */
export const HoldPreview = ({ frame, tile, placeholderUri, rights, page, onOpen, onOption, onClosed }: Props) => {
  const { t } = useTranslation(["event", "report", "common"]);
  const { photo } = frame;
  const {
    overlay,
    place,
    lifted,
    closing,
    amount,
    photoStyle,
    pictureStyle,
    optionsStyle,
    pull,
    close,
    openInViewer,
    onOptionsHeight,
    onPicture,
    onShape,
  } = useHoldPreview({ photoId: photo.id, tile, onClosed });
  // Links are signed anew on every read; the picture behind them stays the same.
  const [copy, setCopy] = useState(() => copyOf(photo));
  const [optionsRoom, setOptionsRoom] = useState(0);
  const scrolls = optionsRoom > place.optionsHeight + 1;
  const [atEnd, setAtEnd] = useState(false);

  return (
    <GestureHandlerRootView
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
      pointerEvents={closing ? "none" : "auto"}
    >
      <View
        ref={overlay}
        testID="hold-preview"
        collapsable={false}
        className="flex-1"
        accessibilityViewIsModal={!closing}
        onAccessibilityEscape={() => close()}
      >
        <PageBlur page={page} amount={amount} />
        <GestureDetector gesture={pull()}>
          <View className="absolute inset-0">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common:actions.dismiss")}
              className="absolute inset-0"
              onPress={() => close()}
            />
            <Animated.View
              style={[
                { position: "absolute", left: 0, top: 0, overflow: "hidden", width: place.width, height: place.height },
                photoStyle,
              ]}
              className="rounded-frame"
            >
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={t("gallery.photoBy", { name: photoOwnerName(t, frame) })}
                className="flex-1"
                onPress={() => openInViewer(() => onOpen(frame))}
              >
                <Animated.View style={[{ flex: 1 }, pictureStyle]}>
                  {placeholderUri ? (
                    <Photo source={{ uri: placeholderUri }} contentFit="cover" className="absolute inset-0" />
                  ) : null}
                  <RetryingPhoto
                    testID="hold-preview-thumbnail"
                    {...photoPreview(photo)}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    className="absolute inset-0"
                    onLoad={({ source }) => onShape(source)}
                    onDisplay={onPicture}
                  />
                  {copy && lifted ? (
                    <Photo
                      testID="hold-preview-copy"
                      source={copy}
                      contentFit="cover"
                      transition={200}
                      className="absolute inset-0"
                      onLoad={({ source }) => onShape(source)}
                      onError={() => setCopy(null)}
                    />
                  ) : null}
                </Animated.View>
              </Pressable>
            </Animated.View>
          </View>
        </GestureDetector>
        <GestureDetector gesture={pull(!scrolls)}>
          <Animated.View
            style={[
              {
                position: "absolute",
                top: 0,
                left: (place.width - place.optionsWidth) / 2 + place.x,
                width: place.optionsWidth,
                maxHeight: place.optionsHeight || undefined,
              },
              optionsStyle,
            ]}
                testID="hold-preview-options"
          >
            <View className="shrink overflow-hidden rounded-leader border border-border bg-sheet">
              <ScrollView
                scrollEventThrottle={16}
                onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) =>
                  setAtEnd(contentOffset.y + layoutMeasurement.height > contentSize.height - 1)
                }
                className="shrink grow-0"
                contentContainerClassName="px-4"
                scrollEnabled={scrolls}
                onContentSizeChange={(_, height) => {
                  // And the border above and below.
                  setOptionsRoom(height + 2);
                  onOptionsHeight(height + 2);
                }}
              >
                {photoOptionRows(t, frame, rights).map(({ option, label, icon, danger }, index) => (
                  <MenuAction
                    key={option}
                    first={index === 0}
                    label={label}
                    icon={icon}
                    danger={danger}
                    onPress={() => close(() => onOption(option, frame))}
              {/* Large text on a small phone: there is more under the last row you see. */}
              {scrolls && !atEnd ? (
                <BottomFade testID="hold-preview-more" color={colorTokens.sheet} className="bottom-0 h-12" />
              ) : null}
                  />
                ))}
              </ScrollView>
            </View>
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  );
};
