import { focusManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { clockSays } from "../lib/events";
import type { EventResponseDto } from "../types";

/** How often to ask about an event that is past its closing time and that the API hasn't called closed. */
export const ASK_AGAIN_MS = 60 * 1000;

/** Looks at the clock every minute, and as soon as somebody comes back to the app: no timer runs while it is away. */
export const watchClock = (look: () => void) => {
  const timer = setInterval(look, 60 * 1000);
  const stopWatchingFocus = focusManager.subscribe((isFocused) => isFocused && look());
  return () => {
    clearInterval(timer);
    stopWatchingFocus();
  };
};

/** `clockSays` while the page is open. It is looked at with every render and by `watchClock`, and renders only when it changes. */
export const useClockSays = (event: EventResponseDto | undefined, answeredAt: number) =>
  useSyncExternalStore(watchClock, () => (event ? clockSays(event, answeredAt) : "agrees"));
