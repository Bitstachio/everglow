import { AppIcon } from "@/components/ui/app-icon";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { Funnel } from "phosphor-react-native";

type FilterButtonProps = {
  /** The word beside the funnel while a filter is on: "On". */
  label: string;
  onPress: () => void;
  /** What the button is for, the same whether a filter is on or not: "Filter". */
  accessibilityLabel: string;
  active?: boolean;
  testID?: string;
};

/**
 * Opens a filter sheet: a funnel in a box. While a filter is on, the funnel is
 * filled and the label shows, or things would seem to be missing.
 */
export const FilterButton = ({ label, onPress, accessibilityLabel, active = false, testID }: FilterButtonProps) => (
  <IconButton
    shape="box"
    testID={testID}
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ selected: active }}
    onPress={onPress}
    className={active ? "border-text" : ""}
  >
    <AppIcon icon={Funnel} size="xs" weight={active ? "fill" : "regular"} color={colorTokens.text} />
    {active ? (
      // No larger than a title it may stand beside.
      <EdgePrint tone="text" maxFontSizeMultiplier={MaxTextScale.titleRow}>
        {label}
      </EdgePrint>
    ) : null}
  </IconButton>
);
