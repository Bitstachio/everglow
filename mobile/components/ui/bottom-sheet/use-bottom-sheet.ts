import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Dimensions, Easing, PanResponder, type LayoutChangeEvent } from "react-native";

const OPEN_MS = 280;
const CLOSE_MS = 250;

/** A short downward drag, or a flick, lets go of the sheet. */
const DISMISS_DISTANCE = 72;
const DISMISS_VELOCITY = 0.8;

export const shouldDismissDrag = (distance: number, velocity: number) =>
  distance > DISMISS_DISTANCE || velocity > DISMISS_VELOCITY;

/**
 * How long a sheet let go at `velocity` (points per millisecond) takes for the
 * `distance` left. The easing below starts at twice its average speed, so the
 * sheet leaves at the finger's own speed, and never slower than a tap closes it.
 */
export const closeDuration = (distance: number, velocity: number) =>
  velocity > 0 ? Math.min(CLOSE_MS, (2 * Math.max(0, distance)) / velocity) : CLOSE_MS;

/** Out of sight, however tall the sheet turns out to be. */
const hidden = () => Dimensions.get("window").height;

/** No drag to carry into the next move. */
const STILL = { distance: 0, velocity: 0 };

type SheetMotion = {
  visible: boolean;
  /** Dragged or flicked down far enough. */
  onDismiss: () => void;
  /** Once the sheet has fully gone, so whatever opens next (a picker) isn't dropped by iOS. */
  onClosed?: () => void;
  draggable: boolean;
};

/**
 * Opens, drags and closes a sheet by one value: how far below its place it is,
 * from 0 to the sheet's own height. Every move starts from where the sheet is,
 * so reopening one that is closing, or letting go of a drag, never jumps.
 * The animations run on the UI thread, so they stay smooth while the sheet's
 * content is still rendering.
 */
export const useBottomSheetMotion = ({ visible, onDismiss, onClosed, draggable }: SheetMotion) => {
  const [presented, setPresented] = useState(visible);
  // 0 until the content has been laid out: only then is it known how far to slide.
  const [height, setHeight] = useState(0);
  const [atRest, setAtRest] = useState(false);
  const [release, setRelease] = useState(STILL);
  const [position] = useState(() => new Animated.Value(hidden()));
  const travel = useRef(0);
  const measured = height > 0;

  if (visible && !presented) setPresented(true);
  // Opened again while it is still closing, it has to come to rest again.
  if (!visible && atRest) setAtRest(false);

  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    // From the ref, not `measured`: a second layout can come before the render that knows the first,
    // and setting the position then would stop the opening halfway and leave the sheet out of sight.
    if (travel.current === 0) position.setValue(nativeEvent.layout.height);
    travel.current = nativeEvent.layout.height;
    setHeight(travel.current);
  };

  // `release` is new after every drag, so one that stays open comes back up.
  useEffect(() => {
    if (!presented || (visible && !measured)) return;
    if (visible) {
      const opening = Animated.timing(position, {
        toValue: 0,
        duration: OPEN_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      opening.start(({ finished }) => {
        if (!finished) return;
        setAtRest(true);
        setRelease(STILL);
      });
      return () => opening.stop();
    }
    // Closed before it was measured: it is still out of sight, so it stays there.
    const end = measured ? travel.current : hidden();
    const closing = Animated.timing(position, {
      toValue: end,
      duration: closeDuration(end - release.distance, release.velocity),
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    closing.start(({ finished }) => {
      if (!finished) return;
      position.setValue(hidden());
      setRelease(STILL);
      setPresented(false);
      travel.current = 0;
      setHeight(0);
      setAtRest(false);
    });
    return () => closing.stop();
  }, [visible, presented, measured, release, position]);

  const wasPresented = useRef(presented);
  useEffect(() => {
    if (wasPresented.current && !presented) onClosed?.();
    wasPresented.current = presented;
  }, [presented, onClosed]);

  const pan = useMemo(() => {
    const letGo = (distance: number, velocity: number) => {
      setAtRest(false);
      setRelease({ distance, velocity });
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) => draggable && atRest && dy > 8 && Math.abs(dy) > Math.abs(dx),
      onPanResponderMove: (_, { dy }) => position.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dy, vy }) => {
        const dismisses = draggable && shouldDismissDrag(dy, vy);
        letGo(dy, dismisses ? vy : 0);
        if (dismisses) onDismiss();
      },
      onPanResponderTerminate: () => letGo(0, 0),
    });
  }, [position, draggable, atRest, onDismiss]);

  // Dims and clears with the sheet, under the finger too.
  const shown = useMemo(
    () => position.interpolate({ inputRange: [0, height || 1], outputRange: [1, 0], extrapolate: "clamp" }),
    [position, height],
  );

  return { presented, atRest, position, shown, onLayout, panHandlers: pan.panHandlers };
};
