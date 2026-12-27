import { ArrowMark } from "@/components/ui/arrow-mark";
import { EdgePrint } from "@/components/ui/edge-print";
import { colorTokens } from "@/theme/tokens";
import { Pressable, Text, View } from "react-native";

type WhenFieldProps = {
  heading: string;
  /** "Today" / "Sat, 7 Nov". */
  when: string;
  accessibilityLabel: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
};

/** 04.3 When the roll happens, under its label; tapping it opens the calendar slip. */
export const WhenField = ({ heading, when, accessibilityLabel, disabled = false, onPress, testID }: WhenFieldProps) => (
  <View>
    <EdgePrint className="mb-2.5">{heading}</EdgePrint>
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="flex-row items-center justify-between gap-2 rounded-paper border border-sprocket bg-frame-empty px-4 py-2 active:opacity-80"
      // In points, so it lines up with the film boxes below as they render (EV-165).
      style={{ minHeight: 56 }}
    >
      <Text className="shrink font-display text-input-line text-text">{when}</Text>
      <ArrowMark shape="open" textClass="text-text-button" color={colorTokens.text} />
    </Pressable>
  </View>
);
