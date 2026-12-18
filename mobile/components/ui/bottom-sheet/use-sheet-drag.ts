import { useCallback, useMemo } from "react";
import { Animated, PanResponder } from "react-native";

/** A short downward drag, or a flick, lets go of the sheet. */
const DISMISS_DISTANCE = 72;
const DISMISS_VELOCITY = 0.8;

export const shouldDismissDrag = (distance: number, velocity: number) =>
  distance > DISMISS_DISTANCE || velocity > DISMISS_VELOCITY;

/**
 * Drag the grabber down to follow the finger, then dismiss or spring back.
 * The spring uses the native driver, like the sheet's own slide, so the two can add.
 */
export const useSheetDrag = (onDismiss: () => void, enabled: boolean) => {
  const drag = useMemo(() => new Animated.Value(0), []);

  const pan = useMemo(() => {
    const springBack = () =>
      Animated.spring(drag, { toValue: 0, useNativeDriver: true, overshootClamping: true }).start();

    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        enabled && gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderMove: Animated.event([null, { dy: drag }], { useNativeDriver: false }),
      onPanResponderRelease: (_, gesture) => {
        // Closing holds the sheet where the finger left it (`hold`); one that stays open comes back up.
        springBack();
        if (enabled && shouldDismissDrag(gesture.dy, gesture.vy)) onDismiss();
      },
      onPanResponderTerminate: springBack,
    });
  }, [drag, enabled, onDismiss]);

  // Negative movement clamps to 0 so the sheet never drags up past rest.
  const offset = useMemo(
    () =>
      drag.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 1],
        extrapolateLeft: "clamp",
        extrapolateRight: "extend",
      }),
    [drag],
  );

  const reset = useCallback(() => drag.setValue(0), [drag]);
  const hold = useCallback(() => drag.stopAnimation(), [drag]);

  return { offset, panHandlers: enabled ? pan.panHandlers : undefined, reset, hold };
};
