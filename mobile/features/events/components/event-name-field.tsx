import { EdgePrint } from "@/components/ui/edge-print";
import { colorTokens } from "@/theme/tokens";
import { forwardRef } from "react";
import { TextInput, View, type TextInputProps } from "react-native";

type EventNameFieldProps = Pick<
  TextInputProps,
  "value" | "onChangeText" | "onBlur" | "onSubmitEditing" | "editable" | "placeholder" | "testID"
> & {
  label: string;
  accessibilityLabel: string;
};

/** Name for a new event: edge-print label and a single ruled line. */
export const EventNameField = forwardRef<TextInput, EventNameFieldProps>(
  ({ label, accessibilityLabel, value, ...props }, ref) => (
    <View className="gap-1.5">
      <EdgePrint>{label}</EdgePrint>
      <View className={`border-b-2 pb-2 pt-2.5 ${value ? "border-text" : "border-outline-soft"}`}>
        <TextInput
          ref={ref}
          value={value}
          accessibilityLabel={accessibilityLabel}
          placeholderTextColor={colorTokens.outline}
          autoCapitalize="sentences"
          returnKeyType="next"
          submitBehavior="submit"
          maxLength={100}
          keyboardAppearance="dark"
          selectionColor={colorTokens.pencil}
          cursorColor={colorTokens.pencil}
          className="p-0 font-display text-title-slip text-text"
          // In points: h-8 renders short of the display size with descenders.
          style={{ height: 32 }}
          {...props}
        />
      </View>
    </View>
  ),
);
EventNameField.displayName = "EventNameField";
