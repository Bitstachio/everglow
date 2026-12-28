import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { colorTokens } from "@/theme/tokens";
import { useEffect, useState } from "react";
import { Animated } from "react-native";
import Svg, { Path } from "react-native-svg";

import { pencilArrow, pencilStrokes, type PencilMark, type Point } from "./grease-pencil-paths";

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type PencilTone = "pencil" | "ink" | "stamp";

type GreasePencilProps = {
  /** A mark sized to the box, or `arrow` from `from` to `to` (box coordinates). */
  mark: PencilMark | "arrow";
  from?: Point;
  to?: Point;
  /** How far an arrow bows to the left of its direction, as a fraction of its length. */
  bend?: number;
  width: number;
  height: number;
  /** Pencil on the ground; ink-blue on paper; `stamp`, the deeper red, for red on paper. Default: pencil. */
  tone?: PencilTone;
  strokeWidth?: number;
  /** Repeat a particular gesture. Rings without a seed get a fresh one on mount. */
  seed?: number;
  /** Draw the mark on (250 ms). Reduce Motion shows it already drawn. */
  drawOn?: boolean;
};

const DRAW_MS = 250;

const TONE_COLORS = { pencil: colorTokens.pencil, ink: colorTokens.inkBlue, stamp: colorTokens.stamp };

const Stroke = ({
  d,
  length,
  color,
  strokeWidth,
  animate,
  delay,
}: {
  d: string;
  length: number;
  color: string;
  strokeWidth: number;
  animate: boolean;
  delay: number;
}) => {
  // Hidden means the dash sits a cap's width before the path's start; the gap
  // after it outlasts the path, so no round cap shows at either end until the
  // line itself arrives.
  const hidden = length + strokeWidth;
  const [offset] = useState(() => new Animated.Value(animate ? hidden : 0));

  useEffect(() => {
    if (!animate) {
      offset.setValue(0);
      return;
    }
    // On the UI thread: a ring is drawn while the gallery renders the selection that asked for it.
    const animation = Animated.timing(offset, { toValue: 0, duration: DRAW_MS, delay, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [animate, delay, offset]);

  return (
    <AnimatedPath
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={[length, length + 2 * strokeWidth]}
      strokeDashoffset={offset}
    />
  );
};

/**
 * A grease-pencil mark: ring, tick, cross, underline or strike. Strawberry
 * only ever appears this way. Marks are decorative: whatever they point at is
 * also said in text, so they are hidden from assistive tech.
 */
export const GreasePencil = ({
  mark,
  width,
  height,
  tone = "pencil",
  strokeWidth = 3,
  seed,
  drawOn = false,
  from = [0, height],
  to = [width, 0],
  bend = 0.25,
}: GreasePencilProps) => {
  const reduceMotion = useReduceMotion();
  // Pick once per drawn ring, not during each render. Selection mounts a new
  // ring when marked again, while unrelated updates cannot make it flicker.
  const [ringSeed] = useState(() => Math.floor(Math.random() * 4294967296));
  const gestureSeed = seed ?? (mark === "ring" ? ringSeed : 1);
  const color = TONE_COLORS[tone];
  const strokes =
    mark === "arrow"
      ? pencilArrow(from, to, bend, gestureSeed)
      : pencilStrokes(mark, width, height, strokeWidth, gestureSeed);

  return (
    <Svg
      width={width}
      height={height}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {strokes.map((stroke, index) => (
        <Stroke
          key={index}
          d={stroke.d}
          length={stroke.length}
          color={color}
          strokeWidth={strokeWidth}
          animate={drawOn && !reduceMotion}
          delay={index * 120}
        />
      ))}
    </Svg>
  );
};
