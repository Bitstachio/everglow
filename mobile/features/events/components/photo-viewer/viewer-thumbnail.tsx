import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable } from "react-native";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import type { GalleryPhoto } from "../../lib/event-page";
import { photoPreview } from "../../lib/photo-preview";

/** One photo in the viewer's strip. Memoized, so a swipe renders only the two that change. */
export const ViewerThumbnail = memo(
  ({
    frame,
    selected,
    step,
    onMove,
  }: {
    frame: GalleryPhoto;
    selected: boolean;
    /** Width of one place on the strip, the gap included. */
    step: number;
    onMove: (id: string) => void;
  }) => {
    const { t } = useTranslation("event");
    const unsigned = frame.namePending ? null : t("gallery.unknownUploader");
    const name = frame.by ?? (frame.deleted ? t("photo.deletedAccount") : unsigned);
    return (
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={
          name ? t("photo.labelBy", { number: frame.number, name }) : t("photo.label", { number: frame.number })
        }
        accessibilityState={{ selected }}
        onPress={() => onMove(frame.photo.id)}
        style={{
          width: step - 4,
          height: Math.round(((step - 4) * 9) / 11),
          marginHorizontal: 2,
        }}
        className={selected ? "border-2 border-text active:opacity-80" : "opacity-50"}
      >
        <RetryingPhoto
          testID="viewer-thumbnail-photo"
          {...photoPreview(frame.photo)}
          className="h-full w-full"
          contentFit="cover"
          cachePolicy="memory-disk"
        />
      </Pressable>
    );
  },
);
ViewerThumbnail.displayName = "ViewerThumbnail";
