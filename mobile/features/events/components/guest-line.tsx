import { EdgePrint } from "@/components/ui/edge-print";
import { RuledInput } from "@/components/ui/ruled-input";
import { forwardRef } from "react";
import { View, type TextInput, type TextInputProps } from "react-native";

type GuestLineProps = Pick<
  TextInputProps,
  "value" | "onChangeText" | "onBlur" | "editable" | "placeholder" | "accessibilityLabel"
> & {
  label: string;
  saving?: boolean;
};

/** Optional description on a ruled line that stays dim until something is written. It grows to five lines. */
export const GuestLine = forwardRef<TextInput, GuestLineProps>(({ label, ...props }, ref) => (
  <View className="gap-1.5">
    <EdgePrint>{label}</EdgePrint>
    <RuledInput ref={ref} size="line" maxLines={5} lineBreaks maxLength={255} {...props} />
  </View>
));
GuestLine.displayName = "GuestLine";
