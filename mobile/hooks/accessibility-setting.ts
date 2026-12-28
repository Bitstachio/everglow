import { useSyncExternalStore } from "react";
import { AccessibilityInfo, type AccessibilityChangeEventName } from "react-native";

/**
 * A hook for one of the system's accessibility switches.
 *
 * One answer for the whole app, kept after the last screen that asked has gone,
 * so whatever mounts next starts with the right one instead of finding out a
 * moment later, in the middle of its first animation. False until it has been
 * read once.
 */
export const accessibilitySetting = (read: () => Promise<boolean>, event: AccessibilityChangeEventName) => {
  let on = false;
  const listeners = new Set<() => void>();
  let stopListening: (() => void) | null = null;

  const update = (next: boolean) => {
    if (next === on) return;
    on = next;
    listeners.forEach((listener) => listener());
  };

  const start = () => {
    let active = true;
    void read().then((enabled) => {
      if (active) update(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener(event, update);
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

  return (): boolean => useSyncExternalStore(subscribe, () => on);
};
