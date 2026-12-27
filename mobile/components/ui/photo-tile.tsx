import { colorTokens } from "@/theme/tokens";
import { WarningCircle } from "phosphor-react-native";
import { useState, type ComponentProps } from "react";
import { Animated, Pressable, View, type LayoutChangeEvent, type PressableProps } from "react-native";
import { AppIcon } from "./app-icon";
import { GreasePencil } from "./grease-pencil";
import { Photo } from "./photo";
import { RetryingPhoto, type PhotoVariant } from "./retrying-photo";

type PhotoTileProps = Omit<PressableProps, "children"> & {
  /** Photo URL; omit for an empty frame. */
  uri?: string;
  /** Stable identity for this photo variant, independent of URL signatures. */
  cacheKey?: string;
  /**
   * Shown when `uri` fails for good: the photo itself, for a preview whose
   * thumbnail was never written. Without it the preview stays empty.
   */
  fallback?: PhotoVariant;
  /** `uri` may not be written yet, so a failure is retried before `fallback`. Defaults to true. */
  mayBeLate?: boolean;
  /**
   * Shown under `uri` while it loads or retries, for example the local file of
   * a photo just added whose thumbnail isn't written yet.
   */
  placeholderUri?: string;
  onPreviewReady?: () => void;
  /** Once a picture has loaded, with its own size. */
  onPhotoLoad?: ComponentProps<typeof RetryingPhoto>["onLoad"];
  /** Moves the photo within its place, such as while it is held. */
  photoStyle?: ComponentProps<typeof Animated.View>["style"];
  /** Internal position on the roll, used to seed the pencil marks. */
  number: number;
  /** Seeds the selection ring, so each photo keeps its own ring however often it's marked. Defaults to `number`. */
  ringSeed?: number;
  /** Circled in pencil while selecting. */
  selected?: boolean;
  /** Ticked in pencil: added since the person last looked. */
  isNew?: boolean;
  /**
   * Still uploading, from 0 (just picked) to 1 (uploaded): a warm blur that
   * sharpens as the upload goes. Omit for a photo that's already in the event.
   */
  uploadProgress?: number;
  /** Crossed out in pencil and darkened: it didn't make it. */
  crossed?: boolean;
  accessibilityLabel: string;
};

// Grey turns into the photo softly instead of popping.
const FADE_MS = 150;

// How soft and how warm a photo starts out while uploading.
const MAX_BLUR = 18;
const MAX_CAST = 0.55;

/** The blur and warm cast of a photo `amount` of the way uploaded (0 to 1). */
export const uploadingLook = (amount: number) => {
  const left = 1 - Math.max(0, Math.min(1, amount));
  return { blurRadius: Math.round(MAX_BLUR * left), castOpacity: MAX_CAST * left };
};

/**
 * One square tile in the album grid. Uploader credits live on the open photo;
 * lay tiles out three to a row with the same hairline gap between columns and rows.
 */
export const PhotoTile = ({
  uri,
  cacheKey,
  fallback,
  mayBeLate,
  placeholderUri,
  onPreviewReady,
  onPhotoLoad,
  photoStyle,
  number,
  ringSeed,
  selected = false,
  isNew = false,
  uploadProgress,
  crossed = false,
  className = "",
  ...props
}: PhotoTileProps) => {
  const [size, setSize] = useState(0);
  const amount = Math.max(0, Math.min(1, uploadProgress ?? 1));
  const uploading = !crossed && amount < 1;
  const onLayout = (event: LayoutChangeEvent) => setSize(Math.round(event.nativeEvent.layout.width));

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityState={{ selected }}
      className={`active:opacity-80 ${className}`.trim()}
      {...props}
    >
      <View onLayout={onLayout} className={`aspect-square w-full ${selected ? "p-2" : ""}`.trim()}>
        <Animated.View style={[{ width: "100%", height: "100%" }, photoStyle]}>
          <View className="h-full w-full overflow-hidden bg-frame-empty">
            {placeholderUri ? (
              <Photo
                testID="photo-tile-placeholder"
                source={{ uri: placeholderUri }}
                contentFit="cover"
                className="absolute inset-0 h-full w-full"
              />
            ) : null}
            <RetryingPhoto
              testID="photo-tile-photo"
              uri={uri}
              onDisplay={onPreviewReady}
              onLoad={onPhotoLoad}
              cacheKey={cacheKey}
              fallback={fallback}
              mayBeLate={mayBeLate}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={FADE_MS}
              blurRadius={uploading ? uploadingLook(amount).blurRadius : undefined}
              className="h-full w-full"
            />
            {uploading ? (
              <View
                testID="photo-uploading"
                className="absolute inset-0 bg-developer"
                style={{ opacity: uploadingLook(amount).castOpacity }}
              />
            ) : null}
            {crossed ? <View testID="photo-crossed" className="absolute inset-0 bg-scrim" /> : null}
            {crossed ? (
              <View
                testID="photo-upload-error"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                className="absolute right-1 top-1 rounded-full bg-ground p-1"
              >
                <AppIcon icon={WarningCircle} size="xs" color={colorTokens.text} />
              </View>
            ) : null}
          </View>
        </Animated.View>
        {crossed && size > 0 ? (
          <View className="absolute inset-0">
            <GreasePencil mark="cross" width={size} height={size} seed={number} drawOn />
          </View>
        ) : null}
        {selected && size > 0 ? (
          <View className="absolute inset-0">
            <GreasePencil mark="ring" width={size} height={size} seed={ringSeed ?? number} drawOn />
          </View>
        ) : null}
        {isNew && !selected && !crossed ? (
          <View className="absolute right-1 top-1">
            <GreasePencil mark="tick" width={22} height={18} strokeWidth={2.5} seed={number} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
};
