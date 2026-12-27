import { useLayoutEffect, useRef, useState } from "react";
import type { View } from "react-native";

/** Points the time keeps from its neighbours when the middle of the screen is too close to one. */
const MIN_GAP = 12;

/**
 * The row puts equal gaps around the time, so it is in the middle of the
 * screen only when the storage and the faces are equally wide. This says how
 * far to move it from there: to the middle, or as near as its neighbours let it.
 *
 * A phone's layout can't do this alone: sides that share the width equally
 * don't stop at their content there, as they do on the web, and would run
 * over the time.
 */
export const useCenteredTime = () => {
  const stockRef = useRef<View>(null);
  const timeRef = useRef<View>(null);
  const peopleRef = useRef<View>(null);
  const [shift, setShift] = useState(0);

  const center = () => {
    if (!stockRef.current || !timeRef.current || !peopleRef.current) return;
    const left = stockRef.current.getBoundingClientRect();
    const right = peopleRef.current.getBoundingClientRect();
    const gap = (right.left - left.right - timeRef.current.getBoundingClientRect().width) / 2;
    // On two lines there is no gap between them, and the time stays where it is.
    const room = Math.max(0, gap - MIN_GAP);
    setShift(Math.min(room, Math.max(-room, (right.width - left.width) / 2)));
  };
  // Before the row is drawn, so the time never jumps.
  useLayoutEffect(center);

  // `onLayout` is for what changes without a render, such as the phone's text size.
  return { stockRef, timeRef, peopleRef, shift, onLayout: center };
};
