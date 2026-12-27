import { cn } from "@/lib/cn";
import { type ReactNode } from "react";
import { Pressable, View, type PressableProps } from "react-native";

type IconButtonTone = "ground" | "paper";

/** `round` for top bars; `box` beside a section's title, where a word may follow the icon. */
type IconButtonShape = "round" | "box";

type IconButtonProps = Omit<PressableProps, "children"> & {
  accessibilityLabel: string;
  children: ReactNode;
  /** Surface the button sits on. `paper` for the invite. Default: ground. */
  tone?: IconButtonTone;
  /**
   * Something behind the button waits for the person: a dot on its ring, which
   * takes no room. Say what waits in the `accessibilityLabel` too.
   */
  dot?: boolean;
  /** Default: round. */
  shape?: IconButtonShape;
};

const TONE_CLASSES: Record<IconButtonTone, string> = {
  // Soft white ring, and a lighter fill while pressed, on the ground.
  ground: "border-outline-soft active:bg-pressed",
  // Paper-ink hairline, and a deeper paper while pressed, on the invite.
  paper: "border-paper-rule active:bg-paper-pressed",
};

const SHAPE_CLASSES: Record<IconButtonShape, string> = {
  round: "size-10 rounded-full",
  box: "min-h-9 min-w-[44px] flex-row gap-1.5 rounded-paper px-3",
};

const HIT_SLOP: Record<IconButtonShape, PressableProps["hitSlop"]> = {
  round: 8,
  // Up and down only: two boxes sit side by side.
  box: { top: 8, bottom: 8 },
};

/**
 * An outlined icon button: a 40pt circle for top bars, or a box beside a
 * section's title. With hitSlop the tap target meets 44pt+. The only round
 * controls are this and the shutter.
 */
export const IconButton = ({
  accessibilityLabel,
  children,
  disabled = false,
  tone = "ground",
  dot = false,
  shape = "round",
  className = "",
  hitSlop = HIT_SLOP[shape],
  ...props
}: IconButtonProps) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: Boolean(disabled) }}
    disabled={disabled}
    hitSlop={hitSlop}
    className={cn(
      "items-center justify-center border",
      SHAPE_CLASSES[shape],
      TONE_CLASSES[tone],
      disabled && "opacity-50",
      className,
    )}
    {...props}
  >
    {children}
    {dot ? (
      // The ground's ring around it keeps it apart from the button's own ring and a bright photo.
      <View
        testID="icon-button-dot"
        pointerEvents="none"
        className="absolute -right-[2px] -top-[2px] size-[12px] rounded-full border-2 border-ground bg-attention"
      />
    ) : null}
  </Pressable>
);
