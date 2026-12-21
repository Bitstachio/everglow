import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// One answer for the whole app, kept after the last screen that asked has gone,
// so whatever mounts next starts with the right motion instead of finding out
// a moment later, in the middle of its first animation.
let reduceMotion = false;
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;

const update = (next: boolean) => {
  if (next === reduceMotion) return;
  reduceMotion = next;
  listeners.forEach((listener) => listener());
};

const start = () => {
  let active = true;
  void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
    if (active) update(enabled);
  });
  const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", update);
  return () => {
    active = false;
    subscription.remove();
  };
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  stopListening ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopListening?.();
    stopListening = null;
  };
};

/** Whether the system's Reduce Motion setting is on. False until it has been read once, at launch. */
export const useReduceMotion = (): boolean => useSyncExternalStore(subscribe, () => reduceMotion);
