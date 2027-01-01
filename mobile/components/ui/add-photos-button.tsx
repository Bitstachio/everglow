import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { LockSimple, Plus } from "phosphor-react-native";
import { Pressable, Text, View, type PressableProps } from "react-native";
import { AppIcon } from "./app-icon";
import { EdgePrint } from "./edge-print";

type AddPhotosButtonProps = Omit<PressableProps, "children"> & {
  accessibilityLabel: string;
  /** Edge print under the shutter, for example "Add photos". */
  label?: string;
  /** Adding photos isn't open yet: a lock, dimmed, and no press. */
  locked?: boolean;
  /**
   * Adding photos is stopped, such as "No space": the word sits in the shutter in place of the plus, and pressing
   * it says why. Name what pressing does in `accessibilityLabel`.
   */
  word?: string;
};

/** Adding photos: a camera shutter, the one large round control. 78pt. When adding is stopped it carries a word. */
export const AddPhotosButton = ({
  accessibilityLabel,
  label,
  locked = false,
  word,
  disabled = false,
  className = "",
  ...props
}: AddPhotosButtonProps) => (
  <View className={`items-center gap-2 ${className}`.trim()}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: (disabled ?? false) || locked }}
      disabled={disabled || locked}
      className={[
        "size-19.5 items-center justify-center rounded-full border-4 border-text active:opacity-80",
        locked ? "opacity-30" : disabled ? "opacity-40" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    >
      <View className="size-15 items-center justify-center rounded-full bg-leader px-1">
        {word ? (
          // Not `adjustsFontSizeToFit`: on iPhone only the letters shrink, not the line height, until they are tiny.
          <Text
            maxFontSizeMultiplier={MaxTextScale.shutterWord}
            className="text-center font-mono-semibold text-edge-print uppercase text-on-leader"
          >
            {word.replaceAll(" ", "\n")}
          </Text>
        ) : (
          <AppIcon icon={locked ? LockSimple : Plus} size="md" color={colorTokens.onLeader} />
        )}
      </View>
    </Pressable>
    {label ? <EdgePrint tone="text">{label}</EdgePrint> : null}
  </View>
);
