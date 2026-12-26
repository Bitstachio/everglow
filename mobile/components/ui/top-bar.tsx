import { AppIcon } from "@/components/ui/app-icon";
import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft, X } from "phosphor-react-native";
import { useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { EdgePrint } from "./edge-print";
import { IconButton } from "./icon-button";

type ChromeTone = "ground" | "paper";

type TopBarProps = {
  /** Edge print in the middle: where you are, for example "You" or "Blocked · 2". */
  title?: string;
  /** Usually a `BackButton` or `CloseButton`. */
  left?: ReactNode;
  /** A ghost `Button` such as Edit or Save. */
  right?: ReactNode;
  /** `paper` when the bar sits on the invite's paper. Default: ground. */
  tone?: ChromeTone;
};

const inkFor = (tone: ChromeTone) => (tone === "paper" ? colorTokens.paperInk : colorTokens.text);

const layoutWidth = (event: LayoutChangeEvent) => Math.ceil(event.nativeEvent.layout.width);

type TopBarSideProps = {
  align: "start" | "end";
  /** Shared width of both sides, so the title stays on the bar's center line. */
  width: number;
  onWidth: (width: number) => void;
  children?: ReactNode;
};

/**
 * One side of the bar. The control keeps its own width; the slot then grows to
 * match the wider side. The control stays on the outer edge.
 */
const TopBarSide = ({ align, width, onWidth, children }: TopBarSideProps) => (
  <View
    testID={align === "start" ? "top-bar-start" : "top-bar-end"}
    className={`shrink-0 flex-row items-center ${align === "start" ? "justify-start" : "justify-end"}`}
    style={width > 0 ? { width } : undefined}
  >
    <View
      testID={align === "start" ? "top-bar-start-measure" : "top-bar-end-measure"}
      className="shrink-0"
      onLayout={(event) => onWidth(layoutWidth(event))}
    >
      {children}
    </View>
  </View>
);

/**
 * A screen's top bar: back or cancel on the left, the place in edge print, an action on the right.
 * Each side keeps the width of its control, both sides match the wider one, and a long title
 * ends in "…" in the space that remains.
 */
export const TopBar = ({ title, left, right, tone = "ground" }: TopBarProps) => {
  const [startWidth, setStartWidth] = useState(0);
  const [endWidth, setEndWidth] = useState(0);
  const side = Math.max(startWidth, endWidth);

  const remember = (setWidth: (update: (current: number) => number) => void) => (width: number) => {
    setWidth((current) => (current === width ? current : width));
  };

  return (
    <View className="min-h-14 flex-row items-center gap-2 px-5">
      <TopBarSide align="start" width={side} onWidth={remember(setStartWidth)}>
        {left}
      </TopBarSide>
      {title ? (
        <EdgePrint
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={MaxTextScale.bar}
          tone={tone === "paper" ? "paper" : "edge"}
          className="min-w-0 flex-1 text-center"
        >
          {title}
        </EdgePrint>
      ) : (
        <View className="flex-1" />
      )}
      <TopBarSide align="end" width={side} onWidth={remember(setEndWidth)}>
        {right}
      </TopBarSide>
    </View>
  );
};

type ChromeButtonProps = {
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
  disabled?: boolean;
  /** Matches the surface under the top bar. Default: ground. */
  tone?: ChromeTone;
};

/** The round back button for a `TopBar`. */
export const BackButton = ({ accessibilityLabel, onPress, testID, disabled, tone = "ground" }: ChromeButtonProps) => (
  <IconButton testID={testID} accessibilityLabel={accessibilityLabel} onPress={onPress} disabled={disabled} tone={tone}>
    <CaretLeft size={18} weight="bold" color={inkFor(tone)} />
  </IconButton>
);

/** The round close (X) button: a `TopBar`, a full-screen modal, a dismissible notice. */
export const CloseButton = ({ accessibilityLabel, onPress, testID, disabled, tone = "ground" }: ChromeButtonProps) => (
  <IconButton testID={testID} accessibilityLabel={accessibilityLabel} onPress={onPress} disabled={disabled} tone={tone}>
    <AppIcon icon={X} size="sm" color={inkFor(tone)} />
  </IconButton>
);
