import { onlineManager } from "@tanstack/react-query";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

let holds = 0;

/**
 * Keeps the screen on during long work on photos: a locked phone pauses the app,
 * and the work with it. Call what it returns when the work ends, however it ends.
 * The screen can turn off again once every hold has ended, and while the phone is
 * offline: iOS keeps an upload waiting for the connection, for hours if need be.
 */
export const keepScreenOn = (): (() => void) => {
  holds += 1;
  const tag = `photos-${holds}`;
  // Without it the work still runs, so a failure is nothing to report.
  const hold = () => void activateKeepAwakeAsync(tag).catch(() => undefined);
  const letGo = () => void deactivateKeepAwake(tag).catch(() => undefined);
  if (onlineManager.isOnline()) hold();
  const unsubscribe = onlineManager.subscribe((online) => (online ? hold() : letGo()));
  return () => {
    unsubscribe();
    letGo();
  };
};
