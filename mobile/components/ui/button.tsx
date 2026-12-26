import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import i18n from "@/i18n/instance";
import { colorTokens, type ColorTokenName } from "@/theme/tokens";
import { Warning } from "phosphor-react-native";
import { useState, type ComponentProps } from "react";
import { Pressable, Text, View, type LayoutChangeEvent, type PressableProps } from "react-native";

/**
 * - primary: the white leader, one per screen.
 * - secondary: an outlined leader.
 * - danger: outlined in white with a warning icon. Name the consequence in
 *   the title ("Cut and remove 148"). Never strawberry.
 * - ghost: a text button in edge print.
 *
 * On the invite's paper (`tone="paper"`) the same variants are printed in
 * ink: the primary leader is solid ink, the others an ink outline.
 */
type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

type ButtonTone = "ground" | "paper";

type ButtonProps = Omit<PressableProps, "children" | "style"> & {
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
  /** Surface the button sits on. `paper` for the invite. Default: ground. */
  tone?: ButtonTone;
  /** Only where the label can't grow without a limit: a value of `MaxTextScale`. */
  maxFontSizeMultiplier?: number;
};

const VARIANT_CLASSES: Record<ButtonTone, Record<ButtonVariant, string>> = {
  ground: {
    primary: "min-h-14.5 rounded-leader bg-leader px-5 active:bg-leader-pressed",
    secondary: "min-h-14.5 rounded-leader border border-outline bg-transparent px-5 active:bg-sheet",
    danger: "min-h-14.5 rounded-leader border-2 border-text bg-transparent px-5 active:bg-sheet",
    ghost: "min-h-11 bg-transparent px-2 active:opacity-60",
  },
  paper: {
    primary: "min-h-14.5 rounded-leader bg-paper-ink px-5 active:opacity-80",
    secondary: "min-h-14.5 rounded-leader border border-paper-ink-2 bg-transparent px-5 active:bg-paper-flap",
    danger: "min-h-14.5 rounded-leader border-2 border-paper-ink bg-transparent px-5 active:bg-paper-flap",
    ghost: "min-h-11 bg-transparent px-2 active:opacity-60",
  },
};

const LABEL_CLASSES: Record<ButtonTone, Record<ButtonVariant, string>> = {
  ground: {
    primary: "text-leader-label text-on-leader",
    secondary: "text-leader-label text-text",
    danger: "text-leader-label text-text",
    ghost: "text-text-button text-text",
  },
  paper: {
    primary: "text-leader-label text-paper",
    secondary: "text-leader-label text-paper-ink",
    danger: "text-leader-label text-paper-ink",
    ghost: "text-text-button text-paper-ink",
  },
};

const ICON_TOKEN: Record<ButtonTone, Record<ButtonVariant, ColorTokenName>> = {
  ground: { primary: "onLeader", secondary: "text", danger: "text", ghost: "text" },
  paper: { primary: "paper", secondary: "paperInk", danger: "paperInk", ghost: "paperInk" },
};

const GHOST_HIT_SLOP = { top: 3, bottom: 3 };

/** The one button glyph: "▸" for a button that goes somewhere. */
export const FORWARD_MARK = "▸";

const ForwardMark = ({ labelClass, maxScale }: { labelClass: string; maxScale?: number }) => (
  <Text
    importantForAccessibility="no"
    accessibilityElementsHidden
    maxFontSizeMultiplier={maxScale}
    className={`font-mono-semibold ${labelClass}`}
  >
    {FORWARD_MARK}
  </Text>
);

/**
 * Full-width action bar with a centered mono uppercase label. It never changes
 * size while it works: loading replaces the label with the spinner and keeps
 * the size the button had while idle. A long label (a name) or large system
 * text takes a second line, and the bar grows.
 */
export const Button = ({
  title,
  variant = "primary",
  isLoading = false,
  fullWidth = true,
  icon,
  forward = false,
  tone = "ground",
  disabled = false,
  className = "",
  accessibilityLabel,
  maxFontSizeMultiplier,
  onLayout,
  ...props
}: ButtonProps) => {
  const isDisabled = disabled || isLoading;
  const tint = colorTokens[ICON_TOKEN[tone][variant]];
  const labelClass = LABEL_CLASSES[tone][variant];
  // The spinner is dark where the button is light: the white leader, or paper under an outline.
  const isLight = tone === "paper" ? variant !== "primary" : variant === "primary";
  const leadingIcon = variant === "danger" ? Warning : icon;
  const [idleSize, setIdleSize] = useState<{ width: number; height: number }>();

  const rememberIdleSize = (event: LayoutChangeEvent) => {
    if (!isLoading) {
      const { width, height } = event.nativeEvent.layout;
      setIdleSize((current) => (current?.width === width && current?.height === height ? current : { width, height }));
    }
    onLayout?.(event);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: isDisabled, busy: isLoading }}
      disabled={isDisabled}
      // A text button is drawn lower than the 44pt a finger needs.
      hitSlop={variant === "ghost" ? GHOST_HIT_SLOP : undefined}
      onLayout={rememberIdleSize}
      className={[
        "flex-row items-center justify-center py-2",
        fullWidth ? "w-full" : "self-start",
        VARIANT_CLASSES[tone][variant],
        isDisabled ? "opacity-50" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      // Not a function: next to a className, that would be dropped.
      style={isLoading && idleSize ? { minWidth: idleSize.width, minHeight: idleSize.height } : undefined}
      {...props}
    >
      {isLoading ? (
        <Spinner tone={isLight ? "accentForeground" : "accent"} label={i18n.t("actions.loading", { ns: "common" })} />
      ) : (
        <View className="shrink flex-row items-center gap-3">
          {leadingIcon ? <AppIcon icon={leadingIcon} size="sm" color={tint} /> : null}
          <Text
            numberOfLines={2}
            maxFontSizeMultiplier={maxFontSizeMultiplier}
            className={`shrink text-center font-mono-semibold uppercase ${labelClass}`}
          >
            {title}
          </Text>
          {forward ? <ForwardMark labelClass={labelClass} maxScale={maxFontSizeMultiplier} /> : null}
        </View>
      )}
    </Pressable>
  );
};
