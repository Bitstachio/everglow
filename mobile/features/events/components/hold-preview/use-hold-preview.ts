import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackHandler, useWindowDimensions, type View } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { HELD_SCALE, OPTIONS_GAP, placePreview, shapeOf, type HeldTile, type Square } from "../../lib/hold-preview";
import { shouldDismiss, snapSpring } from "../photo-viewer/paging";

const DIM_MS = 200;
const CLOSE_MS = 250;
/** The options follow once the photo is on its way, and go before it is back. */
const OPTIONS_DELAY_MS = 100;
const OPTIONS_IN_MS = 160;
const OPTIONS_OUT_MS = 100;
/** The photo lifts once its picture is drawn. One that has none doesn't keep anyone waiting. */
const PICTURE_WAIT_MS = 150;
/** The viewer fades in over the preview, which goes once it is covered. */
const VIEWER_FADE_MS = 400;
/** The photo in the grid is back a moment before the one above it goes, so nothing blinks. */
const HAND_OVER_MS = 40;
/** How much smaller a drag down makes the photo, and how far it is until that. */
const DRAG_SHRINK = 0.12;
const DRAG_LENGTH = 300;

const EVEN = { reduceMotion: ReduceMotion.Never, easing: Easing.out(Easing.quad) };

/**
 * A photo lifting out of the grid and going back, on the UI thread. `lift`
 * takes it from its square in the grid (0) to its own shape in its place (1),
 * by transforms alone, so no picture is ever laid out or decoded again.
 */
export const useHoldPreview = ({
  photoId,
  tile,
  onClosed,
}: {
  photoId: string;
  tile: HeldTile;
  onClosed: () => void;
}) => {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const overlay = useRef<View>(null);

  const [square, setSquare] = useState<Square | null>(null);
  const [optionsHeight, setOptionsHeight] = useState(0);
  const [aspect, setAspect] = useState(() => shapeOf(photoId));
  const [pictured, setPictured] = useState(false);
  const [closing, setClosing] = useState(false);

  const measure = useCallback(
    (then: (square: Square) => void) =>
      tile.measure(({ x, y, size }) =>
        overlay.current?.measureInWindow((left, top) => then({ x: x - left, y: y - top, size })),
      ),
    [tile],
  );
  useLayoutEffect(() => measure(setSquare), [measure]);
  useEffect(() => {
    const timer = setTimeout(() => setPictured(true), PICTURE_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // However the preview goes, also when its photo is deleted or the page closes.
  useEffect(() => () => tile.show(true), [tile]);

  const place = placePreview({
    screen,
    insets,
    tile: square ?? { x: 0, y: screen.height / 2, size: 0 },
    aspect: aspect ?? 1,
    optionsHeight,
    textScale: screen.fontScale,
  });

  const lift = useSharedValue(0);
  const shown = useSharedValue(0);
  const options = useSharedValue(0);
  const drag = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0, size: 0 });

  const lifted = square !== null && optionsHeight > 0 && pictured;
  const started = useRef(false);
  // The first thing chosen is the only one, also when a second tap comes before the next render.
  const over = useRef(false);
  useEffect(() => {
    // Closed before its picture was there: it doesn't open any more.
    if (!lifted || started.current || over.current) return;
    started.current = true;
    // It starts as small as the finger left it.
    const left = (square.size * (1 - HELD_SCALE)) / 2;
    start.set({ x: square.x + left, y: square.y + left, size: square.size * HELD_SCALE });
    lift.set(reduceMotion ? 1 : withSpring(1, { ...snapSpring(false), reduceMotion: ReduceMotion.Never }));
    shown.set(withTiming(1, { duration: DIM_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
    options.set(withDelay(OPTIONS_DELAY_MS, withTiming(1, { ...EVEN, duration: OPTIONS_IN_MS }), ReduceMotion.Never));
    tile.show(false);
  }, [lifted, square, reduceMotion, tile, start, lift, shown, options]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const after = (ms: number, then: () => void) => {
    timer.current = setTimeout(then, ms);
  };

  /**
   * Puts the photo back, then runs `then`: what an option does. Until that has
   * run the preview still catches every touch, or a second tap would open the
   * photo behind it.
   */
  const close = (then?: () => void) => {
    if (over.current) return;
    over.current = true;
    setClosing(true);
    // Where its tile is now: photos may have arrived meanwhile.
    measure((now) => {
      if (now.size > 0) start.set(now);
    });
    const back = { ...EVEN, duration: CLOSE_MS };
    if (!reduceMotion) lift.set(withTiming(0, back));
    shown.set(withTiming(0, back));
    options.set(withTiming(0, { ...EVEN, duration: OPTIONS_OUT_MS }));
    drag.set(withTiming(0, back));
    after(CLOSE_MS, () => {
      tile.show(true);
      after(HAND_OVER_MS, () => {
        onClosed();
        then?.();
      });
    });
  };

  /** Leaves the preview where it is for the viewer to cover. */
  const openInViewer = (open: () => void) => {
    if (over.current) return;
    over.current = true;
    setClosing(true);
    open();
    after(VIEWER_FADE_MS, onClosed);
  };

  const closeNow = useRef(close);
  useLayoutEffect(() => {
    closeNow.current = close;
  });
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeNow.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  /** A pull down takes the photo and its options along, and closes them from far or fast enough. */
  const pull = (enabled = true) =>
    Gesture.Pan()
      .enabled(enabled && lifted && !closing)
      .activeOffsetY(10)
      .failOffsetY(-10)
      .onUpdate(({ translationY }) => {
        drag.set(Math.max(0, translationY));
      })
      .onEnd(({ translationY, velocityY }) => {
        if (shouldDismiss(translationY, velocityY)) scheduleOnRN(close);
        else drag.set(withSpring(0, { ...snapSpring(reduceMotion), reduceMotion: ReduceMotion.Never }));
      });

  const amount = useDerivedValue(() => shown.value * Math.max(0, 1 - drag.value / DRAG_LENGTH));
  const { x, y, width, height } = place;
  const photoStyle = useAnimatedStyle(() => {
    const from = start.value;
    const mix = (a: number, b: number) => a + (b - a) * lift.value;
    const scaleX = mix(from.size, width) / width;
    const scaleY = mix(from.size, height) / height;
    return {
      opacity: reduceMotion ? shown.value : 1,
      transform: [
        { translateX: mix(from.x + from.size / 2, x + width / 2) - width / 2 },
        { translateY: mix(from.y + from.size / 2, y + height / 2) - height / 2 + drag.value },
        { scale: 1 - (DRAG_SHRINK * Math.min(drag.value, DRAG_LENGTH)) / DRAG_LENGTH },
        { scaleX },
        { scaleY },
      ],
    };
  });
  // The frame above squeezes the picture; this undoes it, so the picture is cropped instead.
  const pictureStyle = useAnimatedStyle(() => {
    const from = start.value.size;
    const scaleX = (from + (width - from) * lift.value) / width;
    const scaleY = (from + (height - from) * lift.value) / height;
    const cover = Math.max(scaleX, scaleY);
    return scaleX > 0 && scaleY > 0
      ? { transform: [{ scaleX: cover / scaleX }, { scaleY: cover / scaleY }] }
      : { transform: [{ scaleX: 1 }, { scaleY: 1 }] };
  });
  const optionsStyle = useAnimatedStyle(() => {
    const from = start.value;
    const mix = (a: number, b: number) => a + (b - a) * lift.value;
    const center = mix(from.y + from.size / 2, y + height / 2) + drag.value;
    const shrunk = 1 - (DRAG_SHRINK * Math.min(drag.value, DRAG_LENGTH)) / DRAG_LENGTH;
    return {
      opacity: options.value * Math.max(0, 1 - drag.value / DRAG_LENGTH),
      transform: [{ translateY: center + (mix(from.size, height) * shrunk) / 2 + OPTIONS_GAP }],
    };
  });

  return {
    overlay,
    place,
    lifted,
    closing,
    amount,
    photoStyle,
    pictureStyle,
    optionsStyle,
    pull,
    close,
    openInViewer,
    onOptionsHeight: setOptionsHeight,
    onPicture: () => setPictured(true),
    /** For a photo the grid hadn't drawn yet. */
    onShape: ({ width: wide, height: tall }: { width: number; height: number }) => {
      if (aspect === undefined && wide > 0 && tall > 0) setAspect(wide / tall);
    },
  };
};
