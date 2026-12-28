import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import Animated from "react-native-reanimated";
import { Button } from "@/components/ui/button";
import { Photo } from "@/components/ui/photo";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import { Spinner } from "@/components/ui/spinner";
import { MaxTextScale } from "@/constants/text-scale";
import type { GalleryPhoto } from "../../lib/event-page";
import type { usePhotoPageStyle, usePhotoPager } from "./use-photo-pager";
import { useViewerPhoto, type RenewPhoto } from "./use-viewer-photo";
import { useZoomedOriginal } from "./use-zoomed-original";

/**
 * One frame in the viewer: its thumbnail underneath, its photo on top when the
 * pager asks for it, and over that the original once someone zooms in. Each
 * stays mounted under the next, so the frame is never blank while one loads,
 * reloads, stalls or renews. Only the current frame shows loading and failure,
 * and can be retried.
 */
export const ViewerPhoto = ({
  frame,
  label,
  active,
  full,
  zoomedSize,
  fadeMs,
  pageStyle,
  chromeStyle,
  onAspect,
  onRetry,
}: {
  frame: GalleryPhoto;
  label: string;
  /** The frame on screen, rather than a neighbour kept ready. */
  active: boolean;
  /** Load the photo as well as the thumbnail. */
  full: boolean;
  /** How many times the screen's size to draw the original at; null until someone zooms in. */
  zoomedSize: number | null;
  /** How long a sharper picture takes to fade in over the one under it. */
  fadeMs: number;
  /** Where a zoom or a drag has the pictures. */
  pageStyle: ReturnType<typeof usePhotoPageStyle>;
  /** Fades what lies over the pictures as they are dragged away. */
  chromeStyle: ReturnType<typeof usePhotoPager>["chromeStyle"];
  /** The photo has loaded: its width divided by its height. */
  onAspect: (aspect: number) => void;
  onRetry: RenewPhoto;
}) => {
  const { t } = useTranslation(["event", "common"]);
  const { status, isOnline, attempt, refreshing, retry, onProgress, onDisplay, onError, source, isCopy, thumbnailUri } =
    useViewerPhoto({ photo: frame.photo, active, onRetry });
  const zoomed = useZoomedOriginal({
    photo: frame.photo,
    showingCopy: active && isCopy && status === "loaded",
    wanted: zoomedSize !== null && status === "loaded",
    onRetry,
  });

  const pictures = (
    <View className="flex-1">
      <View className="absolute inset-0">
        <RetryingPhoto
          testID={active ? "photo-viewer-thumbnail" : `photo-preview-${frame.photo.id}`}
          uri={thumbnailUri}
          cacheKey={`photo:${frame.photo.id}:thumbnail`}
          contentFit="contain"
          className="h-full w-full"
        />
      </View>
      {full && status !== "failed" && !refreshing ? (
        <Photo
          key={`${attempt}:${source.cacheKey}`}
          testID={active ? "photo-viewer-photo" : `photo-original-${frame.photo.id}`}
          accessibilityLabel={active ? label : undefined}
          source={source}
          transition={{ duration: fadeMs, effect: "cross-dissolve" }}
          contentFit="contain"
          // A copy has more pixels than the screen, and a zoom shows them while
          // the original is on its way. An original can be too large to draw.
          allowDownscaling={!isCopy}
          className="h-full w-full"
          onProgress={onProgress}
          onLoad={({ source: { width, height } }) => {
            if (width > 0 && height > 0) onAspect(width / height);
          }}
          onDisplay={onDisplay}
          onError={onError}
        />
      ) : null}
      {zoomed.ahead && zoomed.source ? (
        // Out of sight: it only puts the original in the disk cache, for the zoom.
        <Photo
          testID="photo-viewer-ahead"
          source={zoomed.source}
          priority="low"
          className="absolute h-px w-px opacity-0"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
      {zoomedSize !== null && zoomed.source ? (
        // Laid out larger and scaled back down to the same place, so it keeps
        // the detail the zoom shows and moves with the page's own transform.
        // Not with `scale`: it scales depth too, and inside the page's own zoom
        // iOS then draws the photo at a fraction of its size and stretches it.
        <View
          pointerEvents="none"
          className="absolute"
          style={{
            width: `${zoomedSize * 100}%`,
            height: `${zoomedSize * 100}%`,
            left: `${(1 - zoomedSize) * 50}%`,
            top: `${(1 - zoomedSize) * 50}%`,
            transform: [{ scaleX: 1 / zoomedSize }, { scaleY: 1 / zoomedSize }],
          }}
        >
          <Photo
            key={zoomed.source.uri}
            testID="photo-viewer-zoomed"
            source={zoomed.source}
            transition={{ duration: fadeMs, effect: "cross-dissolve" }}
            contentFit="contain"
            className="h-full w-full"
            onError={zoomed.onError}
          />
        </View>
      ) : null}
      {active && status === "loading" ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <Spinner tone="foreground" label={t("viewer.loading")} />
        </View>
      ) : null}
    </View>
  );

  return (
    <>
      {/* What a zoom and a drag move: the pictures, not the line that says what went wrong. */}
      <Animated.View
        testID={`photo-page-${frame.photo.id}`}
        style={[{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }, pageStyle]}
      >
        {pictures}
      </Animated.View>
      {active && status === "failed" ? (
        // Along the top, so the thumbnail still shows and what a save says at the foot doesn't cover it.
        <Animated.View
          testID="photo-viewer-failed"
          style={chromeStyle}
          className="absolute inset-x-0 top-0 min-h-12 flex-row items-center justify-center gap-3 bg-scrim px-5"
        >
          {/* The button's size and limit, so the two stand on one line of text at any text size. */}
          <Text
            accessibilityRole="alert"
            maxFontSizeMultiplier={MaxTextScale.bar}
            className="shrink py-2 font-mono text-text-button uppercase text-text-2"
          >
            {isOnline ? t("viewer.loadFailed") : t("common:loadState.offlineEdge")}
          </Text>
          {/* A text button starts at the top of a row by itself; this centers it. */}
          <View>
            <Button
              title={t("common:actions.retry")}
              variant="ghost"
              fullWidth={false}
              maxFontSizeMultiplier={MaxTextScale.bar}
              isLoading={refreshing}
              onPress={() => void retry()}
            />
          </View>
        </Animated.View>
      ) : null}
    </>
  );
};
