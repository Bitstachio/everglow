import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Dimensions } from "react-native";

/** Full window so tall sheets (filters, etc.) clear the screen before the modal unmounts. */
const SHEET_SLIDE_DISTANCE = Dimensions.get("window").height;
const OPEN_DURATION_MS = { scrim: 200, sheet: 280 };
const CLOSE_DURATION_MS = { scrim: 200, sheet: 250 };

/**
 * `onClosed` runs once the sheet has fully gone, so whatever opens next (a picker) isn't dropped by iOS.
 * With reduced motion the sheet stays put and the scrim fades; otherwise the sheet slides.
 * Both run on the UI thread, so they stay smooth while the sheet's content is still rendering.
 */
export const useBottomSheetPresentation = (visible: boolean, onClosed?: () => void, reduceMotion = false) => {
  const [presented, setPresented] = useState(visible);
  const presentedRef = useRef(visible);
  const visibleRef = useRef(visible);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const scrimOpacity = useMemo(() => new Animated.Value(0), []);
  const sheetTranslateY = useMemo(() => new Animated.Value(SHEET_SLIDE_DISTANCE), []);

  if (visible && !presented) {
    setPresented(true);
  }

  useEffect(() => {
    visibleRef.current = visible;
    animation.current?.stop();

    if (visible) {
      presentedRef.current = true;
      scrimOpacity.setValue(0);
      sheetTranslateY.setValue(reduceMotion ? 0 : SHEET_SLIDE_DISTANCE);
      animation.current = reduceMotion
        ? Animated.timing(scrimOpacity, {
            toValue: 1,
            duration: OPEN_DURATION_MS.scrim,
            useNativeDriver: true,
          })
        : Animated.parallel([
            Animated.timing(scrimOpacity, {
              toValue: 1,
              duration: OPEN_DURATION_MS.scrim,
              useNativeDriver: true,
            }),
            Animated.timing(sheetTranslateY, {
              toValue: 0,
              duration: OPEN_DURATION_MS.sheet,
              useNativeDriver: true,
            }),
          ]);
      animation.current.start();
      return () => animation.current?.stop();
    }

    if (!presentedRef.current) return;

    animation.current = reduceMotion
      ? Animated.timing(scrimOpacity, {
          toValue: 0,
          duration: CLOSE_DURATION_MS.scrim,
          useNativeDriver: true,
        })
      : Animated.parallel([
          Animated.timing(scrimOpacity, {
            toValue: 0,
            duration: CLOSE_DURATION_MS.scrim,
            useNativeDriver: true,
          }),
          Animated.timing(sheetTranslateY, {
            toValue: SHEET_SLIDE_DISTANCE,
            duration: CLOSE_DURATION_MS.sheet,
            useNativeDriver: true,
          }),
        ]);
    animation.current.start(({ finished }) => {
      if (!finished || visibleRef.current) return;
      presentedRef.current = false;
      setPresented(false);
    });

    return () => animation.current?.stop();
  }, [visible, reduceMotion, scrimOpacity, sheetTranslateY]);

  const wasPresented = useRef(presented);
  useEffect(() => {
    if (wasPresented.current && !presented) onClosed?.();
    wasPresented.current = presented;
  }, [presented, onClosed]);

  return {
    presented,
    scrimOpacity,
    sheetTranslateY,
    pointerEvents: visible ? ("auto" as const) : ("none" as const),
  };
};
