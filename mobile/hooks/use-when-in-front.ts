import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useRef } from "react";

/**
 * Runs what a finished request leads to, such as going back or opening the
 * event, only while this screen is in front. Covered by another screen, for
 * example one opened from a notification, it waits until this one is back:
 * the router would otherwise close or replace the screen on top. Once this
 * screen has been left, it never runs. While one waits, later ones are dropped.
 */
export const useWhenInFront = () => {
  const navigation = useNavigation();
  const waiting = useRef<(() => void) | null>(null);

  useFocusEffect(
    useCallback(() => {
      const action = waiting.current;
      waiting.current = null;
      action?.();
    }, []),
  );

  return useCallback(
    (action: () => void) => {
      if (navigation.isFocused()) action();
      else waiting.current ??= action;
    },
    [navigation],
  );
};
