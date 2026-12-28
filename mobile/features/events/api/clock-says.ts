import { useSyncExternalStore } from "react";
import { clockSays } from "../lib/events";
import type { EventResponseDto } from "../types";

/** How often to ask about an event that is past its closing time and that the API hasn't called closed. */
export const ASK_AGAIN_MS = 60 * 1000;

const everyMinute = (look: () => void) => {
  const timer = setInterval(look, 60 * 1000);
  return () => clearInterval(timer);
};

/** `clockSays` while the page is open. It is looked at with every render and every minute, and renders only when it changes. */
export const useClockSays = (event: EventResponseDto | undefined, answeredAt: number) =>
  useSyncExternalStore(everyMinute, () => (event ? clockSays(event, answeredAt) : "agrees"));
