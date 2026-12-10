import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { Photo } from "@/components/ui/photo";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import { ScreenState } from "@/components/ui/screen-state";
import { useIsOnline } from "@/hooks/use-is-online";
import { Spinner } from "@/components/ui/spinner";
import type { GalleryPhoto } from "../../lib/event-page";
import { useViewerPhoto, type RenewPhoto } from "./use-viewer-photo";

/**
 * One frame in the viewer: its thumbnail underneath, and its original on top
 * when the pager asks for it. The thumbnail stays mounted the whole time, so
 * the frame is never blank while the original loads, reloads, stalls or
 * renews. Only the current frame shows loading and failure, and can be
 * retried.
 */
export const ViewerPhoto = ({
  frame,
  label,
  active,
  original,
  fadeMs,
  onRetry,
}: {
  frame: GalleryPhoto;
  label: string;
  /** The frame on screen, rather than a neighbour kept ready. */
  active: boolean;
  /** Load the original as well as the thumbnail. */
  original: boolean;
  /** How long the original takes to fade in over the thumbnail. */
  fadeMs: number;
  onRetry: RenewPhoto;
}) => {
  const { t } = useTranslation(["event", "common"]);
  const { status, attempt, refreshing, retry, onProgress, onDisplay, onError, originalUri, thumbnailUri } =
    useViewerPhoto({ photo: frame.photo, active, onRetry });
  const isOnline = useIsOnline();

  return (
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
      {original && status !== "failed" && !refreshing ? (
        <Photo
          key={attempt}
          testID={active ? "photo-viewer-photo" : `photo-original-${frame.photo.id}`}
          accessibilityLabel={active ? label : undefined}
          source={{ uri: originalUri, cacheKey: `photo:${frame.photo.id}:original` }}
          transition={{ duration: fadeMs, effect: "cross-dissolve" }}
          contentFit="contain"
          className="h-full w-full"
          onProgress={onProgress}
          onDisplay={onDisplay}
          onError={onError}
        />
      ) : null}
      {active && status === "loading" ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <Spinner tone="foreground" label={t("viewer.loading")} />
        </View>
      ) : null}
      {active && status === "failed" ? (
        <View className="absolute inset-0 justify-center bg-viewer px-5">
          <ScreenState
            inline
            state="error"
            message={t("viewer.loadFailed")}
            offline={!isOnline}
            retrying={refreshing}
            onRetry={() => void retry()}
          />
        </View>
      ) : null}
    </View>
  );
};
