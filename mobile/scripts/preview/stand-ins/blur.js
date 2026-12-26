// expo-blur as phones draw it. Its web version turns every color up at once, at the first touch of blur.
import { forwardRef, useImperativeHandle, useRef } from "react";
import { View } from "react-native";

const look = (intensity) => ({
  backdropFilter: `blur(${intensity * 0.2}px)`,
  backgroundColor: `rgba(0, 0, 0, ${(intensity / 100) * 0.75})`,
});

export const BlurView = forwardRef(function BlurView({ intensity = 50, style, testID, pointerEvents }, ref) {
  const box = useRef(null);
  // Reanimated moves `intensity` through this.
  useImperativeHandle(ref, () => ({
    setNativeProps: ({ style: next }) => Object.assign(box.current.style, look(next?.intensity ?? intensity)),
  }));
  return <View ref={box} testID={testID} pointerEvents={pointerEvents} style={[style, look(intensity)]} />;
});
export const BlurTargetView = View;
