import { AppIcon } from "@/components/ui/app-icon";
import { EdgePrint } from "@/components/ui/edge-print";
import { colorTokens } from "@/theme/tokens";
import { Funnel } from "phosphor-react-native";
import { Pressable } from "react-native";

type FilterButtonProps = {
  label: string;
  onPress: () => void;
  /** Defaults to `label`. Keep this stable (e.g. "Filter") when the visible label adds "· On". */
  accessibilityLabel?: string;
  active?: boolean;
  testID?: string;
};

/** Bordered funnel control that opens a filter sheet. Active when a filter is applied. */
export const FilterButton = ({
  label,
  onPress,
  accessibilityLabel = label,
  active = false,
  testID,
}: FilterButtonProps) => (
  <Pressable
    testID={testID}
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ selected: active }}
    hitSlop={8}
    onPress={onPress}
    className={[
      "min-h-9 flex-row items-center gap-1.5 rounded-paper border px-3 py-1.5 active:bg-sheet",
      active ? "border-text" : "border-outline-soft",
    ].join(" ")}
  >
    <AppIcon icon={Funnel} size="xs" color={active ? colorTokens.text : colorTokens.edge} />
    <EdgePrint tone={active ? "text" : "edge"}>{label}</EdgePrint>
  </Pressable>
);
