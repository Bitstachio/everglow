import { PhotoTile } from "@/components/ui/photo-tile";
import { memo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Animated, Easing, View } from "react-native";
import { photoSeed, type GalleryPhoto } from "../lib/event-page";
import { HELD_SCALE, HOLD_MS, rememberShape, type HeldTile } from "../lib/hold-preview";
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
  /** Whether a photo gets smaller while it is held: only on its way to a preview, and not with Reduce Motion. */
  givesWay: () => boolean;
  onOpen: (frame: GalleryPhoto) => void;
  onHold: (frame: GalleryPhoto, tile: HeldTile) => void;
  /** An option chosen without a hold, by a screen reader or switch control. */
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

/** A tap or the start of a scroll is over before the photo gives way. */
const GIVES_AFTER_MS = 100;

/**
 * A held photo: it gives way under the finger, and its place is empty while it
 * is above the page. Both move without rendering the tile.
 */
const useHeldPhoto = () => {
  const box = useRef<View>(null);
  const [scale] = useState(() => new Animated.Value(1));
  const [opacity] = useState(() => new Animated.Value(1));
  const [tile] = useState<HeldTile>(() => ({
    measure: (then) => box.current?.measureInWindow((x, y, size) => then({ x, y, size })),
    show: (visible) => opacity.setValue(visible ? 1 : 0),
  }));
  const press = (toValue: number, delay: number, duration: number) =>
    Animated.timing(scale, {
      toValue,
      delay,
      duration,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  return {
    box,
    tile,
    photoStyle: { opacity, transform: [{ scale }] },
    giveWay: () => press(HELD_SCALE, GIVES_AFTER_MS, HOLD_MS - GIVES_AFTER_MS),
    letGo: () => press(1, 0, 120),
  };
};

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
    givesWay,
    onOpen,
    onHold,
    onOption,
    onPreviewReady,
  }: GalleryTileProps) => {
    const { t } = useTranslation(["event", "report"]);
    const { photo, number } = frame;
    const by = frame.by ?? (frame.deleted ? t("photo.deletedAccount") : null);
    const label = by ? t("photo.labelBy", { number, name: by }) : t("photo.label", { number });
    const { box, tile, photoStyle, giveWay, letGo } = useHeldPhoto();
    const options = selected
      ? [{ option: "select" as const, label: t("gallery.deselect") }]
      : photoOptionRows(t, frame, rights).filter(({ option }) => option === "select" || !hidesSelectHint);

    return (
      <View className="w-[33.33%] p-0.5">
        <View ref={box} collapsable={false}>
          <PhotoTile
            testID="gallery-photo"
            {...photoPreview(photo)}
            placeholderUri={placeholderUri}
            onPreviewReady={() => onPreviewReady(photo.id)}
            onPhotoLoad={({ source }) => rememberShape(photo.id, source)}
            photoStyle={photoStyle}
            number={number}
            isNew={frame.isNew}
            ringSeed={photoSeed(photo.id)}
            selected={selected}
            delayLongPress={HOLD_MS}
            onPressIn={() => {
              if (givesWay()) giveWay();
            }}
            onPressOut={letGo}
            onLongPress={() => onHold(frame, tile)}
            accessibilityLabel={frame.isNew ? t("photo.new", { label }) : label}
            // What a hold offers, without one: actions for screen readers and switch control.
            accessibilityHint={hidesSelectHint ? undefined : t("gallery.optionsHint")}
            accessibilityActions={options.map((row) => ({ name: row.option, label: row.label }))}
            onAccessibilityAction={({ nativeEvent }) => {
              const chosen = options.find(({ option }) => option === nativeEvent.actionName);
              if (chosen) onOption(chosen.option, frame);
            }}
            onPress={() => onOpen(frame)}
          />
        </View>
      </View>
    );
  },
  sameTile,
);
GalleryTile.displayName = "GalleryTile";
