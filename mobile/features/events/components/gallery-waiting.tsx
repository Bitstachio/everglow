import { useTranslation } from "react-i18next";
import { View } from "react-native";

/** More than fit under the cover on a tall phone; the rest would only be drawn off screen. */
const MOST_TILES = 15;

/** Empty tiles where the photos will be, while the first ones load, so nothing moves when they land. */
export const GalleryWaiting = ({ count }: { count: number }) => {
  const { t } = useTranslation("common");
  return (
    <View
      testID="gallery-waiting"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("actions.loading")}
      className="flex-row flex-wrap px-0.5"
    >
      {/* A hair under a third: three exact thirds round past the line's width on some phones, and wrap to two. */}
      {Array.from({ length: Math.min(count, MOST_TILES) }, (_, index) => (
        <View key={index} className="w-[33.33%] p-0.5">
          <View className="aspect-square w-full bg-frame-empty" />
        </View>
      ))}
    </View>
  );
};
