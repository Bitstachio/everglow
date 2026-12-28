import { cn } from "@/lib/cn";
import { useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { GreasePencil, type PencilTone } from "./grease-pencil";

type CircledProps = {
  children: ReactNode;
  /** Off leaves the child alone, with no ring and no measuring. Default: on. */
  circled?: boolean;
  /**
   * How far the ring reaches past the child, in points: one number on every
   * side, or `x` across and `y` above and below.
   */
  margin?: number | { x: number; y: number };
  /** Moves the ring up, for handwriting whose ink sits high in its line. */
  lift?: number;
  /** Repeat a particular ring; without one it is drawn fresh on mount. */
  seed?: number;
  strokeWidth?: number;
  /** The ring's colour. Default: pencil. */
  tone?: PencilTone;
  /** Layout of the box around the child, such as `items-center`. */
  className?: string;
};

/**
 * A child circled in grease pencil, the ring sized from the child's own layout
 * so it stays centred as the text or control changes. The ring draws on.
 */
export const Circled = ({
  children,
  circled = true,
  margin = 12,
  lift = 0,
  seed,
  strokeWidth,
  tone,
  className,
}: CircledProps) => {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { x, y } = typeof margin === "number" ? { x: margin, y: margin } : margin;
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize({ width: Math.round(width), height: Math.round(height) });
  };

  return (
    <View className={cn(className)} onLayout={circled ? onLayout : undefined}>
      {children}
      {circled && size.width > 0 ? (
        // The ring sits over the child; without this, its box eats presses on
        // the shutter and other controls underneath (empty-event first shot).
        <View testID="circled-ring" pointerEvents="none" className="absolute" style={{ left: -x, top: -y - lift }}>
          <GreasePencil
            mark="ring"
            width={size.width + 2 * x}
            height={size.height + 2 * y}
            strokeWidth={strokeWidth}
            seed={seed}
            tone={tone}
            drawOn
          />
        </View>
      ) : null}
    </View>
  );
};
