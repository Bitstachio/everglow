import { cn } from "@/lib/cn";
import { colorTokens } from "@/theme/tokens";
import type { ComponentProps } from "react";
import { Pressable, Text, View } from "react-native";
import { AppIcon } from "./app-icon";

type MenuActionProps = {
  label: string;
  icon: ComponentProps<typeof AppIcon>["icon"];
  onPress: () => void;
  /** A way out, such as Block or Leave the roll: the label dims. */
  muted?: boolean;
  /** Why it doesn't do what it says yet, under the label, which dims. */
  reason?: string;
  disabled?: boolean;
  /** The first row of a menu with no header above it: no rule on top. */
  first?: boolean;
  testID?: string;
};

/** One action in a menu sheet: its label in tracked mono caps, its icon on the right, ruled above. */
export const MenuAction = ({
  label,
  icon,
  onPress,
  muted = false,
  reason,
  disabled = false,
  first = false,
  testID,
}: MenuActionProps) => {
  const dim = muted || reason !== undefined;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={reason ? `${label}, ${reason}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        "min-h-12 flex-row items-center justify-between gap-4 border-t border-line py-4 active:opacity-60",
        first && "border-t-0",
      )}
    >
      <View className="flex-1 gap-1">
        <Text
          numberOfLines={1}
          className={cn("font-mono-semibold uppercase text-text-button", dim ? "text-edge" : "text-text")}
        >
          {label}
        </Text>
        {reason ? <Text className="font-sans text-body text-text-2">{reason}</Text> : null}
      </View>
      <AppIcon icon={icon} size="sm" color={dim ? colorTokens.edge : colorTokens.text} />
    </Pressable>
  );
};
