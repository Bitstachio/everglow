import type { ReactNode } from "react";
import { Text, View } from "react-native";

/** The title sizes a mark stands beside, as in `app/global.css`: `text-body` and `text-name`. */
const TITLES = {
  body: { fontSize: 15, lineHeight: 20 },
  name: { fontSize: 16, lineHeight: 20 },
} as const;

/** Funnel Sans draws the middle of its capitals this far below the middle of the line, as a part of the font size. */
const CAPITALS_BELOW_MIDDLE = 0.0375;

type FirstLineMarkProps = {
  /** The size of the title beside it. */
  beside: keyof typeof TITLES;
  /** The circle or box. */
  children: ReactNode;
};

/**
 * Holds a circle or box level with the capitals on the first line of the title
 * beside it, in a row with `items-start`. The empty line in here grows with the
 * phone's text size, so the mark stays there when the title is larger or wraps.
 */
export const FirstLineMark = ({ beside, children }: FirstLineMarkProps) => {
  const { fontSize, lineHeight } = TITLES[beside];
  return (
    <View className="flex-row items-center">
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={{ fontSize, lineHeight: lineHeight + 2 * CAPITALS_BELOW_MIDDLE * fontSize }}
      >
        {"\u200b"}
      </Text>
      {children}
    </View>
  );
};
