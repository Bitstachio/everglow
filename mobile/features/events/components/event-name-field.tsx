import { EdgePrint } from "@/components/ui/edge-print";
import { RuledInput } from "@/components/ui/ruled-input";
import { forwardRef } from "react";
import { View, type TextInput, type TextInputProps } from "react-native";

type EventNameFieldProps = Pick<
  TextInputProps,
  "value" | "onChangeText" | "onBlur" | "onSubmitEditing" | "editable" | "placeholder" | "testID"
> & {
  label: string;
  accessibilityLabel: string;
  saving?: boolean;
};

/** Name for a new event: edge-print label and a ruled line that grows to three. */
export const EventNameField = forwardRef<TextInput, EventNameFieldProps>(({ label, ...props }, ref) => (
  <View className="gap-1.5">
    <EdgePrint>{label}</EdgePrint>
    <RuledInput
      ref={ref}
      size="title"
      autoCapitalize="sentences"
      returnKeyType="next"
      maxLines={3}
      maxLength={100}
      {...props}
    />
  </View>
));
EventNameField.displayName = "EventNameField";
