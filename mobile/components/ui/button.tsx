import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import i18n from "@/i18n/instance";
import { colorTokens, type ColorTokenName } from "@/theme/tokens";
import { Warning } from "phosphor-react-native";
import type { ComponentProps } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";

/**
 * - primary: the white leader, one per screen.
 * - secondary / outline: an outlined leader.
 * - danger: outlined in white with a warning icon. Name the consequence in
 *   the title ("Cut and remove 148"). Never strawberry.
 * - ghost: a text button in edge print.
 */
type ButtonVariant = "primary" | "secondary" | "outline" | "danger" | "ghost";

type ButtonProps = Omit<PressableProps, "children"> & {
  title: string;
  variant?: ButtonVariant;
  isLoading?: boolean;
  fullWidth?: boolean;
  /** Optional leading icon, tinted to match the label. */
  icon?: ComponentProps<typeof AppIcon>["icon"];
  /**
   * The button goes somewhere (another screen, a sheet of options): draw "▸"
   * after the label. Buttons that act in place carry no mark. Decorative; the
   * glyph is never part of the label.
   */
  forward?: boolean;
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "h-14.5 rounded-leader bg-leader px-5 active:bg-accent-active",
  secondary: "h-14.5 rounded-leader border border-outline bg-transparent px-5 active:bg-sheet",
  outline: "h-14.5 rounded-leader border border-outline bg-transparent px-5 active:bg-sheet",
  danger: "h-14.5 rounded-leader border-2 border-text bg-transparent px-5 active:bg-sheet",
  ghost: "h-11 bg-transparent px-2 active:opacity-60",
};

const LABEL_CLASSES: Record<ButtonVariant, string> = {
  primary: "text-leader-label text-on-leader",
  secondary: "text-leader-label text-text",
  outline: "text-leader-label text-text",
  danger: "text-leader-label text-text",
  ghost: "text-text-button text-text",
};

const ICON_TOKEN: Record<ButtonVariant, ColorTokenName> = {
  primary: "onLeader",
  secondary: "text",
  outline: "text",
  danger: "text",
  ghost: "text",
};

/** The one button glyph: "▸" for a button that goes somewhere. */
export const FORWARD_MARK = "▸";

const ForwardMark = ({ variant }: { variant: ButtonVariant }) => (
  <Text
    importantForAccessibility="no"
    accessibilityElementsHidden
    className={`font-mono-semibold ${LABEL_CLASSES[variant]}`}
  >
    {FORWARD_MARK}
  </Text>
);

/** The leader: a strip of film's end, 58pt tall, with a mono uppercase label. */
export const Button = ({
  title,
  variant = "primary",
  isLoading = false,
  fullWidth = true,
  icon,
  forward = false,
  disabled = false,
  className = "",
  accessibilityLabel,
  ...props
}: ButtonProps) => {
  const isDisabled = disabled || isLoading;
  const tint = colorTokens[ICON_TOKEN[variant]];
  const leadingIcon = variant === "danger" ? Warning : icon;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: isDisabled, busy: isLoading }}
      disabled={isDisabled}
      className={[
        "flex-row items-center",
        variant === "ghost" ? "justify-center" : "justify-between",
        fullWidth ? "w-full" : "self-start",
        VARIANT_CLASSES[variant],
        isDisabled ? "opacity-50" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    >
      {isLoading ? (
        <View className="flex-1 items-center">
          <Spinner
            tone={variant === "primary" ? "accentForeground" : "accent"}
            label={i18n.t("actions.loading", { ns: "common" })}
          />
        </View>
      ) : (
        <>
          <View className="flex-row items-center gap-3">
            {leadingIcon ? <AppIcon icon={leadingIcon} size="sm" color={tint} /> : null}
            <Text className={`font-mono-semibold uppercase ${LABEL_CLASSES[variant]}`}>{title}</Text>
            {/* A text button keeps its mark next to the label; a leader puts it at the far end. */}
            {forward && variant === "ghost" ? <ForwardMark variant={variant} /> : null}
          </View>
          {forward && variant !== "ghost" ? <ForwardMark variant={variant} /> : null}
        </>
      )}
    </Pressable>
  );
};
