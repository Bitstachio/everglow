import { Text, View, type ViewStyle } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

type NoticeProps = {
  message: string;
  /** Where it sits: how far from the bottom of the screen. */
  className?: string;
  style?: ViewStyle;
};

const FADE_IN = FadeIn.duration(150);
const FADE_OUT = FadeOut.duration(200);

/** The result of an action, on the same white strip as the note on arriving in an event. */
export const NoticeStrip = ({ message }: { message: string }) => (
  <View className="w-full rounded-leader bg-leader px-4 py-3">
    <Text accessibilityLiveRegion="polite" className="text-center font-sans-semibold text-body text-on-leader">
      {message}
    </Text>
  </View>
);

/** The result of an action, for a few seconds over the foot of the screen. `useNotice` holds the message. */
export const Notice = ({ message, className = "", style }: NoticeProps) => (
  // Reanimated's view takes no class names, so it covers the screen and only fades.
  <Animated.View
    pointerEvents="none"
    entering={FADE_IN}
    exiting={FADE_OUT}
    style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
  >
    <View className={`absolute left-5 right-5 ${className}`.trim()} style={style}>
      <NoticeStrip message={message} />
    </View>
  </Animated.View>
);
