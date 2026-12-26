import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

type ArrowMarkProps = {
  /** `forward`: "▸" after a button's label. `open`: "›" at the end of a field that opens something. */
  shape: "forward" | "open";
  /** The label's type size, so the arrow grows with the label. */
  textClass: string;
  /** The label's own limit, so the arrow stops growing with it. */
  maxFontSizeMultiplier?: number;
  color: string;
};

/** Drawn on a letter 8.1 wide and 16 high; the middle of the label's capitals is at 8.35. */
const PATHS = {
  forward: "M1 5.25 L7.2 8.35 L1 11.45 Z",
  open: "M2.4 5.55 L5.5 8.35 L2.4 11.15",
};

/**
 * An arrow beside a label, level with its capitals. It is drawn, not typed: "▸"
 * isn't in the app's font, so every phone took it from another one, and both
 * arrows stood lower than the capitals. Decorative.
 */
export const ArrowMark = ({ shape, textClass, maxFontSizeMultiplier, color }: ArrowMarkProps) => (
  <View
    testID={`arrow-${shape}`}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    className="shrink-0"
  >
    {/* An empty letter: it gives the arrow its room and grows with the phone's text size. */}
    <Text maxFontSizeMultiplier={maxFontSizeMultiplier} className={`font-mono-semibold ${textClass}`}>
      {"\u00a0"}
    </Text>
    {/* This box gives the drawing its size: on an iPhone, 100% on the drawing alone is measured against the row. */}
    <View className="absolute inset-0">
      <Svg width="100%" height="100%" viewBox="0 0 8.1 16" preserveAspectRatio="xMinYMid meet">
        <Path
          d={PATHS[shape]}
          fill={shape === "forward" ? color : "none"}
          stroke={shape === "open" ? color : "none"}
          strokeWidth={1.6}
        />
      </Svg>
    </View>
  </View>
);
