import { BlurView } from "expo-blur";
import { Platform, View } from "react-native";
import Animated, { useAnimatedProps, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { useReduceTransparency } from "@/hooks/use-reduce-transparency";

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

/**
 * How strong the blur gets, out of 100. The tint darkens along with it, by
 * three quarters of it: 45%, so the photo stands out and nothing else needs to.
 */
const STRENGTH = 60;
const TINT = "systemChromeMaterialDark";

const FILL = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } as const;

/**
 * The page behind a held photo, as far gone as `amount` says (0 to 1): blurred
 * and dimmed on an iPhone, and only dimmed with Reduce Transparency and on
 * Android. There a blur needs the whole page inside a view of the library, and
 * that view crashes when its blur is set up with 0 (expo-blur 57).
 */
export const PageBlur = ({ amount }: { amount: SharedValue<number> }) => {
  const blurs = !useReduceTransparency() && Platform.OS !== "android";
  const blur = useAnimatedProps(() => ({ intensity: STRENGTH * amount.value }));
  const dim = useAnimatedStyle(() => ({ opacity: amount.value }));

  return blurs ? (
    <AnimatedBlurView
      testID="page-blur"
      pointerEvents="none"
      tint={TINT}
      intensity={0}
      animatedProps={blur}
      style={FILL}
    />
  ) : (
    <Animated.View testID="page-dim" pointerEvents="none" style={[FILL, dim]}>
      <View className="flex-1 bg-scrim" />
    </Animated.View>
  );
};
