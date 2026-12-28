import { MaxTextScale } from "@/constants/text-scale";
import { cn } from "@/lib/cn";
import { type ReactNode } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";

type ChipVariant = "outline" | "soft";

type ChipProps = Omit<PressableProps, "children"> & {
  label: string;
  selected?: boolean;
  /** Leading affordance (icon). */
  icon?: ReactNode;
  /**
   * outline — bordered toolbar chips (filters, sort).
   * soft — filled selectable chips (filter roles).
   */
  variant?: ChipVariant;
};

const VARIANT_CLASSES: Record<ChipVariant, { idle: string; selected: string }> = {
  outline: {
    idle: "border border-outline-soft bg-transparent",
    selected: "border border-text bg-sheet",
  },
  soft: {
    idle: "bg-sheet",
    selected: "bg-leader",
  },
};

export const Chip = ({
  label,
  selected = false,
  icon,
  variant = "outline",
  disabled = false,
  className = "",
  accessibilityLabel,
  accessibilityHint,
  ...props
}: ChipProps) => {
  const isDisabled = disabled ?? false;
  const surface = selected ? VARIANT_CLASSES[variant].selected : VARIANT_CLASSES[variant].idle;
  const labelInk = variant !== "soft" ? "text-text" : selected ? "text-on-leader" : "text-text-2";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected, disabled: isDisabled }}
      disabled={isDisabled}
      hitSlop={4}
      className={cn(
        "min-h-11 flex-row items-center justify-center gap-2 rounded-paper py-2 active:opacity-60",
        variant === "soft" ? "px-3" : "px-4",
        surface,
        isDisabled && "opacity-50",
        className,
      )}
      {...props}
    >
      {icon ? <View className="items-center justify-center">{icon}</View> : null}
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={MaxTextScale.titleRow}
        className={cn("font-mono-semibold text-text-button uppercase", labelInk)}
      >
        {label}
      </Text>
    </Pressable>
  );
};
