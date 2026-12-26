import { AppIcon } from "@/components/ui/app-icon";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { Funnel } from "phosphor-react-native";

type FilterButtonProps = {
  label: string;
  onPress: () => void;
  /** Defaults to `label`. Keep this stable (e.g. "Filter") when the visible label says it is on. */
  accessibilityLabel?: string;
  active?: boolean;
  /**
   * For a row with little room: a white funnel, without the label. While a
   * filter is on, the funnel is filled and the label ("On") shows, or photos
   * would seem to be missing.
   */
  iconOnly?: boolean;
  testID?: string;
};

/** Bordered funnel control that opens a filter sheet. Active when a filter is applied. */
export const FilterButton = ({
  label,
  onPress,
  accessibilityLabel = label,
  active = false,
  iconOnly = false,
  testID,
}: FilterButtonProps) => (
  <IconButton
    shape="box"
    testID={testID}
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ selected: active }}
    // Nothing sits beside it when it has its word.
    hitSlop={iconOnly ? undefined : 8}
    onPress={onPress}
    className={active ? "border-text" : ""}
  >
    <AppIcon
      icon={Funnel}
      size="xs"
      weight={iconOnly && active ? "fill" : "regular"}
      color={active || iconOnly ? colorTokens.text : colorTokens.edge}
    />
    {active || !iconOnly ? (
      <EdgePrint
        tone={active ? "text" : "edge"}
        // No larger than the title it stands beside.
        maxFontSizeMultiplier={iconOnly ? MaxTextScale.titleRow : undefined}
      >
        {label}
      </EdgePrint>
    ) : null}
  </IconButton>
);
