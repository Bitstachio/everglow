import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View, type ViewStyle } from "react-native";
import { EdgePrint } from "@/components/ui/edge-print";
import { Photo } from "@/components/ui/photo";
import { Spinner } from "@/components/ui/spinner";
import { fetchEventPhoto } from "@/features/events/api/queries";
import { useViewerPhoto } from "@/features/events/components/photo-viewer/use-viewer-photo";
import { REPORT_BLUR } from "@/features/events/lib/photo-preview";
import type { PhotoResponseDto } from "@/features/events/types";

type ReportPhotoProps = {
  photo: PhotoResponseDto;
  /** Blurred until the organizer taps to look. */
  revealed: boolean;
  onReveal: () => void;
  /** Its size until it is looked at. */
  size: ViewStyle;
};

/**
 * The reported photo. It loads like a photo in the viewer: an expired link is
 * renewed once by itself, and a photo that still doesn't load says so and is
 * asked for again, with a new link, on a tap.
 */
export const ReportPhoto = ({ photo, revealed, onReveal, size }: ReportPhotoProps) => {
  const { t } = useTranslation("report");
  /** Width over height of the photo itself, known once it loads. */
  const [shape, setShape] = useState<number>();
  const { status, attempt, refreshing, retry, source, onProgress, onDisplay, onError } = useViewerPhoto({
    photo,
    active: true,
    onRetry: () => fetchEventPhoto(photo.id),
  });
  const failed = status === "failed" && !refreshing;
  const loading = refreshing || status === "loading";

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={
        failed ? t("decide.loadFailedLabel") : revealed ? t("decide.lookedLabel") : t("decide.lookLabel")
      }
      disabled={revealed && !failed}
      onPress={failed ? () => void retry() : onReveal}
      className="overflow-hidden bg-frame-empty active:opacity-80"
      // Once looked at it is the whole photo, in its own shape.
      style={revealed && shape && !failed ? { aspectRatio: shape } : size}
    >
      {failed || refreshing ? null : (
        <Photo
          key={`${attempt}:${source.cacheKey}`}
          testID="report-check-photo"
          source={source}
          className="h-full w-full"
          contentFit="cover"
          blurRadius={revealed ? 0 : REPORT_BLUR.page}
          onLoad={({ source: { width, height } }) => {
            if (width && height) setShape(width / height);
          }}
          onProgress={onProgress}
          onDisplay={onDisplay}
          onError={onError}
        />
      )}
      {failed || loading || !revealed ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center px-5">
          {failed ? (
            <EdgePrint tone="text" className="text-center">
              {t("decide.loadFailed")}
            </EdgePrint>
          ) : revealed ? (
            <Spinner tone="foreground" />
          ) : (
            <EdgePrint tone="text">{t("decide.tapToLook")}</EdgePrint>
          )}
        </View>
      ) : null}
    </Pressable>
  );
};
