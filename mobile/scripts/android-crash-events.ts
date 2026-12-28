/**
 * Finds in Android's own event log when the app crashed or stopped responding.
 *
 * The CI emulator hides error dialogs, so that one about another program can't
 * cover the app. This check is what still notices one about the app itself.
 */

import { execFileSync } from "node:child_process";

import { codeName } from "./ios-crash-reports";
import type { PhoneFindings } from "./maestro-attempt-summary";

/**
 * The app's events in `adb logcat -b events -v brief`: a crash with its error's type, or `null` when the app stopped
 * responding. The error's message is left out, because it can hold anything.
 *
 *   I/am_crash( 512): [4321,0,social.everglow.app,551042630,java.lang.IllegalStateException,<message>,File.java,12,0]
 *   I/am_anr  ( 512): [0,4321,social.everglow.app,551042630,<reason>]
 */
export const appEvents = (log: string, appId: string): (string | null)[] =>
  [...log.matchAll(/^\S+\/am_(crash|anr)\s*\([ \d]+\): \[\d+,\d+,([^,]+),-?\d+,([^,\]]*)/gm)]
    .filter(([, , process]) => process === appId)
    .map(([, event, , type]) => (event === "crash" ? codeName(type) : null));

/**
 * Looks for the app's events since the last look, or since the emulator started. Throws when the log can't be read.
 * That error holds what adb printed, so never print it.
 */
export const androidCrashFinder = (appId: string): (() => PhoneFindings) => {
  let seen = 0;
  return () => {
    const log = execFileSync("adb", ["logcat", "-b", "events", "-d", "-v", "brief", "-s", "am_crash:V", "am_anr:V"], {
      encoding: "utf8",
      // Without this, what adb writes to stderr goes to the public log.
      stdio: ["ignore", "pipe", "pipe"],
      // adb waits forever for an emulator that is gone.
      timeout: 60_000,
    });
    const all = appEvents(log, appId);
    const fresh = all.slice(seen);
    seen = all.length;
    return {
      crashes: fresh.flatMap((type) => (type === null ? [] : [[type]])),
      freezes: fresh.filter((type) => type === null).length,
    };
  };
};
