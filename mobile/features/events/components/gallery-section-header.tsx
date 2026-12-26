import { Button } from "@/components/ui/button";
import { FilterButton } from "@/components/ui/filter-button";
import { Spinner } from "@/components/ui/spinner";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type GallerySectionHeaderProps = {
  /** Null when the photos couldn't be loaded, so how many there are isn't known. */
  count: number | null;
  /** Photos for another filter are on their way, so how many there are isn't known yet. */
  counting?: boolean;
  onFilterPress: () => void;
  filterActive?: boolean;
  /** Hide Filter when the gallery has nothing to narrow. */
  showFilter?: boolean;
  /** Starts selecting photos. Left out when there is nothing to select. */
  onSelectPress?: () => void;
  selectDisabled?: boolean;
  /** Select goes away but keeps its place, so the photos under the row don't move. */
  selecting?: boolean;
};

/**
 * Section row above the event photo grid: Gallery title with a photo count,
 * with Select and Filter on the right. Large text moves those two under the title.
 */
export const GallerySectionHeader = ({
  count,
  counting = false,
  onFilterPress,
  filterActive = false,
  showFilter = true,
  onSelectPress,
  selectDisabled = false,
  selecting = false,
}: GallerySectionHeaderProps) => {
  const { t } = useTranslation("event");

  return (
    <View
      testID="gallery-section-header"
      className="flex-row flex-wrap items-center justify-end gap-x-3 px-5 pb-2 pt-4"
    >
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={
          counting || count === null ? t("gallery.sectionTitle") : t("gallery.sectionLabel", { count })
        }
        className="grow flex-row items-baseline gap-1.5"
      >
        <Text className="font-display text-title-sheet text-text">{t("gallery.sectionTitle")}</Text>
        {counting ? (
          <Spinner tone="muted" />
        ) : count === null ? null : (
          <Text className="font-sans text-body text-text-2">{t("gallery.sectionCount", { count })}</Text>
        )}
      </View>
      <View className="flex-row items-center gap-1">
        {onSelectPress ? (
          <View
            className={selecting ? "opacity-0" : ""}
            pointerEvents={selecting ? "none" : "auto"}
            accessibilityElementsHidden={selecting}
            importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
          >
            <Button
              title={t("gallery.select")}
              variant="ghost"
              fullWidth={false}
              // No taller than Filter beside it.
              className="-my-1"
              disabled={selectDisabled}
              onPress={onSelectPress}
            />
          </View>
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
    </View>
  );
};
