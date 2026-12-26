import { AppIcon } from "@/components/ui/app-icon";
import { FilterButton } from "@/components/ui/filter-button";
import { IconButton } from "@/components/ui/icon-button";
import { Spinner } from "@/components/ui/spinner";
import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { CheckCircle } from "phosphor-react-native";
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
 * with Select and Filter on the right as two matching icons.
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
    <View testID="gallery-section-header" className="flex-row items-center gap-3 px-5 pb-2 pt-4">
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={
          counting || count === null ? t("gallery.sectionTitle") : t("gallery.sectionLabel", { count })
        }
        className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-1.5"
      >
        <Text maxFontSizeMultiplier={MaxTextScale.titleRow} className="font-display text-title-sheet text-text">
          {t("gallery.sectionTitle")}
        </Text>
        {counting ? (
          <Spinner tone="muted" />
        ) : count === null ? null : (
          <Text maxFontSizeMultiplier={MaxTextScale.titleRow} className="font-sans text-body text-text-2">
            {t("gallery.sectionCount", { count })}
          </Text>
        )}
      </View>
      <View className="flex-row items-center gap-2">
        {onSelectPress ? (
          <View
            className={selecting ? "opacity-0" : ""}
            pointerEvents={selecting ? "none" : "auto"}
            accessibilityElementsHidden={selecting}
            importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
          >
            <IconButton
              shape="box"
              accessibilityLabel={t("gallery.select")}
              disabled={selectDisabled}
              onPress={onSelectPress}
            >
              <AppIcon icon={CheckCircle} size="xs" color={colorTokens.text} />
            </IconButton>
          </View>
        ) : null}
        {showFilter ? (
          <FilterButton
            testID="gallery-filter"
            active={filterActive}
            iconOnly
            label={t("gallery.filter.on")}
            accessibilityLabel={t("gallery.filter.label")}
            onPress={onFilterPress}
          />
        ) : null}
      </View>
    </View>
  );
};
