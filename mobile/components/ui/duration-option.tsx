import { Pressable, Text, View, type PressableProps } from "react-native";
import { EdgePrint } from "./edge-print";

type DurationOptionProps = Omit<PressableProps, "children"> & {
  /** The gallery length in days: 3, 7, 14 or 30. */
  days: number;
  /** Edge print under the number, for example "day roll". */
  label: string;
  /** Edge print at the top of the box, for example "Weekend". */
  name?: string;
  selected?: boolean;
  accessibilityLabel: string;
};

/**
 * Choosing how long a gallery stays open is picking a box of film. Four sit
 * in a row (`flex-1` each, `gap-2`); the chosen one is white.
 */
export const DurationOption = ({
  days,
  label,
  name,
  selected = false,
  className = "",
  ...props
}: DurationOptionProps) => {
  const tone = selected ? "paper" : "edge";
  const count = (
    <Text className={`font-display text-title-screen ${selected ? "text-on-leader" : "text-text"}`}>{days}</Text>
  );
  const caption = (
    <EdgePrint size="frame-label" tone={tone}>
      {label}
    </EdgePrint>
  );

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      className={[
        "min-h-28 flex-1 justify-between overflow-hidden rounded-paper px-2.5 pb-2.5 active:opacity-80",
        name ? "pt-2.5" : "pt-4",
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
      {name ? (
        <>
          <EdgePrint size="frame-label" tone={tone} numberOfLines={1} adjustsFontSizeToFit>
            {name}
          </EdgePrint>
          <View>
            {count}
            {caption}
          </View>
        </>
      ) : (
        <>
          {count}
          {caption}
        </>
      )}
    </Pressable>
  );
};
