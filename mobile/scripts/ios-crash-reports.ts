/**
 * Finds the crash reports macOS writes when the app quits in a simulator, and
 * takes from each only what a public log may show.
 *
 * A report also holds paths with the Mac's user name, device ids and the app's
 * own messages, so nothing else is read from it. The file is never copied to
 * the results.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { PhoneFindings } from "./maestro-attempt-summary";

const REPORTS_DIR = path.join(os.homedir(), "Library", "Logs", "DiagnosticReports");
/** The first line of a report calls a crash this. Hangs and other reports have other numbers. */
const CRASH = "309";
const TOP_LINES = 8;

type Frame = { symbol?: unknown; imageIndex?: unknown };
type Report = {
  exception?: { type?: unknown; signal?: unknown };
  faultingThread?: number;
  threads?: { frames?: Frame[] }[];
  lastExceptionBacktrace?: Frame[];
  usedImages?: { name?: unknown }[];
};

/** A name from the program's code. Anything with a `/`, an `@` or a line break is not one, and is not shown. */
export const codeName = (value: unknown): string =>
  typeof value === "string" && /^[\w\-+[\]:() <>,.*&~$=!?]{1,200}$/.test(value) ? value : "(no name)";

/** One crash in a few lines: the error type, then where in the code it happened. */
const describeCrash = (body: string): string[] => {
  let report: Report;
  try {
    report = JSON.parse(body) as Report;
  } catch {
    return ["(the crash report could not be read)"];
  }
  const frames = report.lastExceptionBacktrace ?? report.threads?.[report.faultingThread ?? 0]?.frames ?? [];
  return [
    `${codeName(report.exception?.type)} ${codeName(report.exception?.signal)}`,
    ...frames
      .slice(0, TOP_LINES)
      .map(
        ({ symbol, imageIndex }) => `${codeName(report.usedImages?.[Number(imageIndex)]?.name)}: ${codeName(symbol)}`,
      ),
  ];
};

/**
 * Looks for the app's crashes after `sinceMs` that an earlier look did not find. Reports of any other program are
 * ignored, also of the app's own extensions.
 */
export const iosCrashFinder = (appId: string, sinceMs: number, dir = REPORTS_DIR): (() => PhoneFindings) => {
  const seen = new Set<string>();
  const crashIn = (file: string): string[][] => {
    const [firstLine, ...rest] = fs.readFileSync(file, "utf8").split("\n");
    try {
      const about = JSON.parse(firstLine) as { bundleID?: unknown; bug_type?: unknown };
      if (about.bundleID !== appId || about.bug_type !== CRASH) return [];
    } catch {
      return [];
    }
    seen.add(file);
    return [describeCrash(rest.join("\n"))];
  };
  return () => {
    // The folder appears with the first crash on a Mac.
    const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const files = names.filter((name) => name.endsWith(".ips")).map((name) => path.join(dir, name));
    const fresh = files.filter((file) => !seen.has(file) && fs.statSync(file).mtimeMs >= sinceMs);
    return { crashes: fresh.flatMap(crashIn), freezes: 0 };
  };
};
