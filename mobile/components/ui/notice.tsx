import { View, type ViewStyle } from "react-native";
import { EdgePrint } from "./edge-print";

type NoticeProps = {
  message: string;
  /** Where it sits: how far from the bottom of the screen. */
  className?: string;
  style?: ViewStyle;
};

/** The result of an action, for a few seconds over the foot of the screen. `useNotice` holds the message. */
export const Notice = ({ message, className = "", style }: NoticeProps) => (
  <View pointerEvents="none" className={`absolute left-5 right-5 items-center ${className}`.trim()} style={style}>
    <EdgePrint accessibilityLiveRegion="polite" tone="text" className="bg-sheet px-3 py-2 text-center">
      {message}
    </EdgePrint>
  </View>
);
