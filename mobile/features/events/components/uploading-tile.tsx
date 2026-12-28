import { PhotoTile } from "@/components/ui/photo-tile";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useUploadProgress, type UploadItem } from "../lib/upload-queue";
import { uploadedAmount } from "../lib/upload-queue-view";

type UploadingTileProps = {
  eventId: string;
  item: UploadItem;
  number: number;
  /** It didn't make it. */
  crossed: boolean;
  onPress: () => void;
};

/** A photo in the grid while it uploads. It follows its own progress, so the rest of the grid stays still. */
export const UploadingTile = memo(({ eventId, item, number, crossed, onPress }: UploadingTileProps) => {
  const { t } = useTranslation("event");
  const uploadProgress = uploadedAmount(useUploadProgress(eventId, item));
  return (
    <View className="w-[33.33%] p-0.5">
      <PhotoTile
        testID="gallery-photo-uploading"
        uri={item.uri}
        number={number}
        uploadProgress={uploadProgress}
        crossed={crossed}
        accessibilityLabel={crossed ? t("queue.photoFailed", { number }) : t("queue.photoUploading", { number })}
        onPress={onPress}
      />
    </View>
  );
});
UploadingTile.displayName = "UploadingTile";
