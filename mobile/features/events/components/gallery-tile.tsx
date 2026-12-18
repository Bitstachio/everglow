import { PhotoTile } from "@/components/ui/photo-tile";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { photoSeed, type GalleryPhoto } from "../lib/event-page";
import { photoPreview } from "../lib/photo-preview";

type GalleryTileProps = {
  frame: GalleryPhoto;
  /** The local file of a photo just added from this phone. */
  placeholderUri?: string;
  selected: boolean;
  /** While photos are being marked, a tap already marks, so nothing explains how. */
  hidesMarkHint: boolean;
  onOpen: (frame: GalleryPhoto) => void;
  onSelect: (frame: GalleryPhoto) => void;
  onPreviewReady: (photoId: string) => void;
};

/**
 * A photo in the event's grid. Hundreds can be mounted at once and the list
 * asks for each of them again whenever the page changes, so a tile renders
 * only when something of its own does: pass it the same frame and handlers.
 */
export const GalleryTile = memo(
  ({ frame, placeholderUri, selected, hidesMarkHint, onOpen, onSelect, onPreviewReady }: GalleryTileProps) => {
    const { t } = useTranslation("event");
    const { photo, number } = frame;
    const by = frame.by ?? (frame.deleted ? t("photo.deletedAccount") : null);
    const label = by ? t("photo.labelBy", { number, name: by }) : t("photo.label", { number });

    return (
      <View className="w-1/3 p-0.5">
        <PhotoTile
          testID="gallery-photo"
          {...photoPreview(photo)}
          placeholderUri={placeholderUri}
          onPreviewReady={() => onPreviewReady(photo.id)}
          number={number}
          isNew={frame.isNew}
          ringSeed={photoSeed(photo.id)}
          selected={selected}
          onLongPress={() => onSelect(frame)}
          accessibilityLabel={frame.isNew ? t("photo.new", { label }) : label}
          // Marking without a long press: an action for screen readers and switch control.
          accessibilityHint={hidesMarkHint ? undefined : t("gallery.markHint")}
          accessibilityActions={[{ name: "mark", label: selected ? t("gallery.unmark") : t("gallery.mark") }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "mark") onSelect(frame);
          }}
          onPress={() => onOpen(frame)}
        />
      </View>
    );
  },
);
GalleryTile.displayName = "GalleryTile";
