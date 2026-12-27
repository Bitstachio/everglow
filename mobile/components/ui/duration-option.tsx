import { MaxTextScale } from "@/constants/text-scale";
import { Pressable, Text, View, type PressableProps } from "react-native";
import { EdgePrint } from "./edge-print";

type DurationOptionProps = Omit<PressableProps, "children"> & {
  /** The gallery length in days: 3, 7, 14 or 30. */
  days: number;
  /** Edge print under the number: "days". */
  label: string;
  selected?: boolean;
  accessibilityLabel: string;
};

/**
 * One gallery length to choose. Four sit in a row (`flex-1` each, `gap-2`);
 * the chosen one is white. The box grows with the text, as far as "14" fits a
 * quarter of the row: shrunk to fit, it would stand small beside a large "3".
 */
export const DurationOption = ({ days, label, selected = false, className = "", ...props }: DurationOptionProps) => {
  const tone = selected ? "paper" : "edge";

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      className={[
        "flex-1 overflow-hidden rounded-paper px-2 pb-2.5 pt-4 active:opacity-80",
        // Keep the border in both states: on Android, dropping it when a box is
        // chosen left the rounded clip stale and the box painted blank white.
        "border",
        selected ? "border-leader bg-leader" : "border-sprocket bg-frame-empty",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    >
      <View className="absolute left-0 right-0 top-0 h-1.5 flex-row gap-1 overflow-hidden opacity-70">
        {Array.from({ length: 12 }, (_, i) => (
          <View key={i} className={`h-1.5 w-1.5 ${selected ? "bg-text-2" : "bg-sprocket"}`} />
        ))}
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={MaxTextScale.bar}
        className={`font-display text-title-screen ${selected ? "text-on-leader" : "text-text"}`}
      >
        {days}
      </Text>
      <EdgePrint
        size="frame-label"
        tone={tone}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={MaxTextScale.titleRow}
      >
        {label}
      </EdgePrint>
    </Pressable>
  );
};
