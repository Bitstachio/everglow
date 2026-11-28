import { Pressable } from "react-native";
import { EdgePrint } from "./edge-print";
import { FilterSheetLabel } from "./filter-sheet-label";

type FilterSheetRowProps = {
  label: string;
  /** Current choice on the right, before the ›. */
  value?: string;
  onPress: () => void;
  disabled?: boolean;
};

/**
 * A Filter sheet option that opens another pane: section label on the left
 * (`FilterSheetLabel`, same type as labels above chip groups), value › on the right.
 */
export const FilterSheetRow = ({ label, value, onPress, disabled = false }: FilterSheetRowProps) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={value ? `${label}, ${value}` : label}
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    className={[
      "flex-row items-center justify-between gap-4 py-1 active:opacity-60",
      disabled ? "opacity-50" : "",
    ]
      .filter(Boolean)
      .join(" ")}
  >
    <FilterSheetLabel numberOfLines={1} className="max-w-[50%] shrink-0">
      {label}
    </FilterSheetLabel>
    {value ? (
      <EdgePrint tone="edge" numberOfLines={1} className="min-w-0 flex-1 text-right">
        {`${value} ›`}
      </EdgePrint>
    ) : (
      <EdgePrint>›</EdgePrint>
    )}
  </Pressable>
);
