import { Button } from "@/components/ui/button";
import { FilterButton } from "@/components/ui/filter-button";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type GallerySectionHeaderProps = {
  count: number;
  onFilterPress: () => void;
  filterActive?: boolean;
  /** Hide Filter when the gallery has nothing to narrow. */
  showFilter?: boolean;
  /** Starts marking photos; hidden when there is nothing to mark. */
  onSelectPress?: () => void;
};

/**
 * Section row above the event photo grid: Gallery title with a photo count,
 * and Select and Filter on the right. Select is the visible way into marking,
 * next to the long press.
 */
export const GallerySectionHeader = ({
  count,
  onFilterPress,
  filterActive = false,
  showFilter = true,
  onSelectPress,
}: GallerySectionHeaderProps) => {
  const { t } = useTranslation("event");

  return (
    <View testID="gallery-section-header" className="flex-row items-center justify-between gap-3 px-5 pb-2 pt-4">
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={t("gallery.sectionLabel", { count })}
        className="min-w-0 flex-1 flex-row items-baseline gap-1.5"
      >
        <Text className="font-display text-title-sheet text-text">{t("gallery.sectionTitle")}</Text>
        <Text className="font-sans text-body text-text-2">{t("gallery.sectionCount", { count })}</Text>
      </View>
      {onSelectPress ? (
        <Button title={t("gallery.select")} variant="ghost" fullWidth={false} onPress={onSelectPress} />
      ) : null}
      {showFilter ? (
        <FilterButton
          testID="gallery-filter"
          active={filterActive}
          label={filterActive ? t("gallery.filter.on") : t("gallery.filter.label")}
          accessibilityLabel={t("gallery.filter.label")}
          onPress={onFilterPress}
        />
      ) : null}
    </View>
  );
};
