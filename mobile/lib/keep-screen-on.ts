import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

let holds = 0;

/**
 * Keeps the screen on during long work on photos: a locked phone pauses the app,
 * and the work with it. Call what it returns when the work ends, however it ends.
 * The screen can turn off again once every hold has ended.
 */
export const keepScreenOn = (): (() => void) => {
  holds += 1;
  const tag = `photos-${holds}`;
  // Without it the work still runs, so a failure is nothing to report.
  void activateKeepAwakeAsync(tag).catch(() => undefined);
  return () => void deactivateKeepAwake(tag).catch(() => undefined);
};
