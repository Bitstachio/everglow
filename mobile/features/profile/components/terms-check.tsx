import { FirstLineMark } from "@/components/ui/first-line-mark";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { cn } from "@/lib/cn";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

type TermsCheckProps = {
  testID?: string;
  checked: boolean;
  onToggle: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  /** The sentence, with its links. */
  children: ReactNode;
};

/** A drawn box ticked in pencil, and the sentence it agrees to. */
export const TermsCheck = ({
  testID,
  checked,
  onToggle,
  accessibilityLabel,
  disabled = false,
  children,
}: TermsCheckProps) => (
  <View className="flex-row items-start gap-3">
    <FirstLineMark beside="body">
      <Pressable
        testID={testID}
        accessibilityRole="checkbox"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        onPress={onToggle}
        hitSlop={15}
        className={cn("size-4.5 border-[1.5px] border-text active:opacity-60", disabled && "opacity-50")}
      >
        {checked ? (
          <View className="absolute -left-1 -top-1.5">
            <GreasePencil mark="tick" width={22} height={24} strokeWidth={2.5} seed={6} drawOn />
          </View>
        ) : null}
      </Pressable>
    </FirstLineMark>
    <Text className="flex-1 font-sans text-body text-text-2">{children}</Text>
  </View>
);
