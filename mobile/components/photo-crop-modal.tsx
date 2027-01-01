import { PhotoCropper } from "@/components/photo-cropper";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { MaxTextScale } from "@/constants/text-scale";
import { cropRect, type CropTransform, type Size } from "@/lib/photo-crop";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageModal } from "@/components/ui/page-modal";
import { useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** The round window's radius in points, as drawn for the profile photo. */
export const ROUND_CROP_RADIUS = 150;

// A shaped window spans the screen less this gutter on each side, in points.
const FRAME_GUTTER = 20;

type PhotoCropModalProps = {
  /** The photo to frame; the crop shows while there is one. */
  photo: PickedImage | null;
  /** The window: a circle for a profile photo, or a rectangle of this aspect ratio. */
  shape: "round" | { aspect: [number, number] };
  /** While the framed photo is being saved: Use spins and Cancel is off. */
  isSaving?: boolean;
  onCancel: () => void;
  /** The framed rectangle, in photo pixels. */
  onUse: (crop: CropRect) => void;
};

/** Move and scale a picked photo under a window, then Use. One crop for the profile photo and the cover. */
export const PhotoCropModal = ({ photo, shape, isSaving = false, onCancel, onUse }: PhotoCropModalProps) => {
  const { t } = useTranslation("common");
  const { width: screenWidth } = useWindowDimensions();
  // A modal is its own native window, so the safe area is padded by hand, as the bottom sheet does.
  const insets = useSafeAreaInsets();
  const round = shape === "round";
  const frameWidth = screenWidth - 2 * FRAME_GUTTER;
  const frame: Size = round
    ? { width: 2 * ROUND_CROP_RADIUS, height: 2 * ROUND_CROP_RADIUS }
    : { width: frameWidth, height: (frameWidth * shape.aspect[1]) / shape.aspect[0] };
  const placement = useRef<{ photo: PickedImage; area: Size; transform: CropTransform } | null>(null);
  // The cropper is mounted again after another page was in front, and then starts where the photo was.
  const [setAside, setSetAside] = useState<typeof placement.current>(null);

  const onUseFrame = () => {
    if (!photo || !placement.current || isSaving) return;
    const { area, transform } = placement.current;
    onUse(cropRect(photo, area, frame, transform));
  };

  return (
    <PageModal
      visible={photo !== null}
      onSetAside={() => setSetAside(placement.current)}
      animationType="fade"
      onRequestClose={isSaving ? () => undefined : onCancel}
      statusBarTranslucent
    >
      <GestureHandlerRootView className="flex-1 bg-viewer">
        {photo ? (
          <PhotoCropper
            uri={photo.uri}
            photo={photo}
            window={frame}
            round={round}
            // A wide photo can be framed whole in a wide window; a circle is filled from the whole screen.
            fill={round ? "screen" : "window"}
            startAt={setAside?.photo === photo ? setAside.transform : undefined}
            onChange={(area, transform) => {
              placement.current = { photo, area, transform };
            }}
          />
        ) : null}
        <View
          pointerEvents="box-none"
          className="flex-1"
          style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
        >
          <View className="min-h-14 flex-row items-center justify-between gap-2 px-3 py-1.5">
            <View className="flex-1 flex-row items-center justify-start">
              <Button
                title={t("actions.cancel")}
                variant="ghost"
                fullWidth={false}
                maxFontSizeMultiplier={MaxTextScale.bar}
                onPress={onCancel}
                disabled={isSaving}
              />
            </View>
            <EdgePrint maxFontSizeMultiplier={MaxTextScale.bar} className="shrink text-center">
              {t("picker.cropTitle")}
            </EdgePrint>
            <View className="flex-1 flex-row items-center justify-end">
              <Button
                title={t("picker.cropUse")}
                variant="ghost"
                fullWidth={false}
                maxFontSizeMultiplier={MaxTextScale.bar}
                onPress={onUseFrame}
                isLoading={isSaving}
              />
            </View>
          </View>
          <View pointerEvents="none" className="mt-auto px-5 pb-6">
            <EdgePrint className="text-center">{t("picker.cropHint")}</EdgePrint>
          </View>
        </View>
      </GestureHandlerRootView>
    </PageModal>
  );
};
