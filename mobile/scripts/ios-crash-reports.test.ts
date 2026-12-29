import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { iosCrashFinder } from "./ios-crash-reports";

const APP = "social.everglow.app";
const PRIVATE =
  "/Users/someone/Library/Devices/0F9D2A97-C482-43D0-BD9F-808939DB6B2A smoke@example.test everglow.social/join";

let dir: string;
const iosCrashes = (appId: string, sinceMs: number, folder: string) => iosCrashFinder(appId, sinceMs, folder)().crashes;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "crash-reports-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Same shape as a report from a simulator: a line about the report, then the report. */
const writeReport = (bundleID: string, { name = "Report.ips", bugType = "309", report = {} } = {}): string => {
  const body = {
    procPath: PRIVATE,
    crashReporterKey: PRIVATE,
    asi: { "libsystem_c.dylib": [PRIVATE] },
    exception: { type: "EXC_CRASH", signal: "SIGABRT", codes: PRIVATE },
    termination: { byProc: PRIVATE },
    faultingThread: 1,
    threads: [
      { frames: [{ symbol: "otherThread", imageIndex: 0 }] },
      {
        frames: [
          { symbol: "abort", imageIndex: 1 },
          { symbol: PRIVATE, imageIndex: 0 },
          { symbol: "-[AppDelegate application:openURL:options:]", imageIndex: 0 },
          { imageIndex: 7 },
        ],
      },
    ],
    usedImages: [{ name: "Everglow", path: PRIVATE }, { name: "libsystem_c.dylib" }],
    ...report,
  };
  const file = path.join(dir, name);
  fs.writeFileSync(file, `${JSON.stringify({ bundleID, bug_type: bugType })}\n${JSON.stringify(body, null, 2)}`);
  return file;
};

test("shows the error type and the crashed thread's top lines, and nothing private", () => {
  writeReport(APP);

  expect(iosCrashes(APP, 0, dir)).toEqual([
    [
      "EXC_CRASH SIGABRT",
      "libsystem_c.dylib: abort",
      "Everglow: (no name)",
      "Everglow: -[AppDelegate application:openURL:options:]",
      "(no name): (no name)",
    ],
  ]);
});

test("prefers where an exception was thrown, and shows at most eight lines", () => {
  const thrown = Array.from({ length: 20 }, (_, line) => ({ symbol: `step${line}`, imageIndex: 0 }));
  writeReport(APP, { report: { lastExceptionBacktrace: thrown } });

  const [crash] = iosCrashes(APP, 0, dir);
  expect(crash).toHaveLength(9);
  expect(crash[1]).toBe("Everglow: step0");
});

test("ignores other programs, the app's extensions, hangs and other files", () => {
  writeReport("com.apple.Preferences", { name: "Preferences.ips" });
  writeReport(`${APP}.widget`, { name: "Widget.ips" });
  writeReport(APP, { name: "Hang.ips", bugType: "298" });
  fs.writeFileSync(path.join(dir, "broken.ips"), "not a report");
  fs.writeFileSync(path.join(dir, "notes.txt"), "Everglow");

  expect(iosCrashes(APP, 0, dir)).toEqual([]);
});

test("ignores a report from before this attempt", () => {
  const file = writeReport(APP);
  fs.utimesSync(file, 1000, 1000);

  expect(iosCrashes(APP, 1_000_001, dir)).toEqual([]);
  expect(iosCrashes(APP, 1_000_000, dir)).toHaveLength(1);
});

test("still counts a crash whose report can't be read", () => {
  fs.writeFileSync(path.join(dir, "Cut.ips"), `${JSON.stringify({ bundleID: APP, bug_type: "309" })}\n{"exception"`);

  expect(iosCrashes(APP, 0, dir)).toEqual([["(the crash report could not be read)"]]);
});

test("finds nothing on a Mac without the folder", () => {
  expect(iosCrashes(APP, 0, path.join(dir, "missing"))).toEqual([]);
});

test("finds each crash once, also one that is written late", () => {
  const look = iosCrashFinder(APP, 0, dir);
  writeReport(APP, { name: "First.ips" });
  expect(look().crashes).toHaveLength(1);
  expect(look().crashes).toHaveLength(0);
  writeReport(APP, { name: "Late.ips" });
  expect(look().crashes).toHaveLength(1);
});
