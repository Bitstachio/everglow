import { BlurTargetView, BlurView } from "expo-blur";
import type { ReactNode, RefObject } from "react";
import { Platform, View } from "react-native";
import Animated, { useAnimatedProps, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { useReduceTransparency } from "@/hooks/use-reduce-transparency";

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

/** Android blurs on the graphics chip from 12 on. Before that it is too slow to animate. */
const canBlur = () => Platform.OS !== "android" || Platform.Version >= 31;

/**
 * How strong the blur gets, out of 100. The tint darkens along with it, by
 * three quarters of it: 45%, so the photo stands out and nothing else needs to.
 */
const STRENGTH = 60;
/**
 * Never 0, which no one can tell from this: the blur's Android view crashes when
 * it is set up with a radius of 0 (expo-blur 57, `configureBlurView`).
 */
const LEAST = 1;
const TINT = "systemChromeMaterialDark";

const FILL = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } as const;

/** What gets blurred. Android can only blur a view made for it; elsewhere it is a plain one. */
export const BlurredPage = ({
  ref,
  hidden,
  children,
}: {
  ref: RefObject<View | null>;
  /** Out of reach of a screen reader, while something covers it. */
  hidden: boolean;
  children: ReactNode;
}) => {
  const Page = canBlur() ? BlurTargetView : View;
  return (
    <Page ref={ref} style={{ flex: 1 }} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}>
      {children}
    </Page>
  );
};

/**
 * The page behind a held photo, as far gone as `amount` says (0 to 1): blurred
 * and dimmed, or only dimmed where a blur is slow or not wanted.
 */
export const PageBlur = ({ page, amount }: { page: RefObject<View | null>; amount: SharedValue<number> }) => {
  const blurs = !useReduceTransparency() && canBlur();
  const blur = useAnimatedProps(() => ({ intensity: Math.max(LEAST, STRENGTH * amount.value) }));
  const dim = useAnimatedStyle(() => ({ opacity: amount.value }));

  return blurs ? (
    <AnimatedBlurView
      testID="page-blur"
      pointerEvents="none"
      tint={TINT}
      intensity={LEAST}
      animatedProps={blur}
      blurTarget={page}
      blurMethod="dimezisBlurViewSdk31Plus"
      style={FILL}
    />
  ) : (
    <Animated.View testID="page-dim" pointerEvents="none" style={[FILL, dim]}>
      <View className="flex-1 bg-scrim" />
    </Animated.View>
  );
};
