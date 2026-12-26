import { PhotoTile } from "@/components/ui/photo-tile";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { photoSeed, type GalleryPhoto } from "../lib/event-page";
import { photoOptionRows, type PhotoOption, type PhotoRights } from "../lib/photo-options";
import { photoPreview } from "../lib/photo-preview";

type GalleryTileProps = {
  frame: GalleryPhoto;
  /** The local file of a photo just added from this phone. */
  placeholderUri?: string;
  selected: boolean;
  /** While photos are being selected, a tap already selects, so nothing explains how. */
  hidesSelectHint: boolean;
  rights: PhotoRights;
  onOpen: (frame: GalleryPhoto) => void;
  onSelect: (frame: GalleryPhoto) => void;
  /** An option chosen by a screen reader or switch control. */
  onOption: (option: PhotoOption, frame: GalleryPhoto) => void;
  onPreviewReady: (photoId: string) => void;
};

/** What a tile draws from a frame. Links are part of the photo, so a photo read again with the same ones is the same. */
const sameFrame = (a: GalleryPhoto, b: GalleryPhoto) =>
  a === b ||
  (a.photo === b.photo &&
    a.number === b.number &&
    a.by === b.by &&
    a.deleted === b.deleted &&
    a.isNew === b.isNew &&
    a.uploader?.name === b.uploader?.name &&
    a.uploader?.isBlockedByCaller === b.uploader?.isBlockedByCaller);

const sameTile = ({ frame: a, ...before }: GalleryTileProps, { frame: b, ...after }: GalleryTileProps) =>
  sameFrame(a, b) && (Object.keys(after) as (keyof typeof after)[]).every((key) => before[key] === after[key]);

/**
 * A photo in the event's grid. Hundreds can be mounted at once and the list
 * asks for each of them again whenever the page changes, so a tile renders
 * only when something it draws does: pass it the same photo and handlers.
 */
export const GalleryTile = memo(
  ({
    frame,
    placeholderUri,
    selected,
    hidesSelectHint,
    rights,
    onOpen,
    onSelect,
    onOption,
    onPreviewReady,
  }: GalleryTileProps) => {
    const { t } = useTranslation(["event", "report"]);
    const { photo, number } = frame;
    const by = frame.by ?? (frame.deleted ? t("photo.deletedAccount") : null);
    const label = by ? t("photo.labelBy", { number, name: by }) : t("photo.label", { number });

    const options = selected
      ? [{ option: "select" as const, label: t("gallery.deselect") }]
      : photoOptionRows(t, frame, rights).filter(({ option }) => option === "select" || !hidesSelectHint);

    return (
      <View className="w-[33.33%] p-0.5">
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
          // What the open photo offers, without opening it: actions for screen readers and switch control.
          accessibilityHint={hidesSelectHint ? undefined : t("gallery.optionsHint")}
          accessibilityActions={options.map((row) => ({ name: row.option, label: row.label }))}
          onAccessibilityAction={({ nativeEvent }) => {
            const chosen = options.find(({ option }) => option === nativeEvent.actionName);
            if (chosen) onOption(chosen.option, frame);
          }}
          onPress={() => onOpen(frame)}
        />
      </View>
    );
  },
  sameTile,
);
GalleryTile.displayName = "GalleryTile";
