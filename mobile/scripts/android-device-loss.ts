/**
 * What to do when adb loses the CI emulator in the middle of a run: wait until it is back, and write down why.
 *
 * The results are public, and adb carries what Maestro types. So a line is only shown when it starts with one of the
 * messages below, which hold nothing but numbers and fixed words, and only up to the end of that message.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

import { failureCode, type DeviceLoss } from "./run-maestro-smoke";

const DEVICE = String.raw`(?:emulator|host)-\d+`;
const ERRNO = "(?:: (?:Success|Broken pipe|Connection reset by peer|Connection timed out|Bad file descriptor))?";

/** Of the adb server, and of adbd, its other half in the emulator: both are built from the same code. */
const ADB_MESSAGES = [
  RegExp(`^${DEVICE}: connection terminated: (?:read failed|write failed|requested stop)`),
  RegExp(`^${DEVICE}: read failed${ERRNO}`),
  RegExp(`^${DEVICE}: (?:read|write) thread spawning`),
  RegExp(`^BlockingConnectionAdapter\\(${DEVICE}\\): (?:resetting|stopping|stopped|already stopped|destructing)`),
  RegExp(`^(?:resetting|kicking) transport 0x[0-9a-f]+ ${DEVICE}`),
  /^adbd started/,
  /^adbd listening on (?:tcp|vsock):\d+/,
];

const SERVICE = "'(?:adbd|init|lmkd|logd|netd|servicemanager|surfaceflinger|vold|zygote|zygote_secondary)'";

const MESSAGES = new Map<string, RegExp[]>(
  Object.entries({
    adb: ADB_MESSAGES,
    adbd: ADB_MESSAGES,
    init: [
      RegExp(`^starting service ${SERVICE}`),
      RegExp(`^\\.\\.\\. started service ${SERVICE} has pid \\d+`),
      RegExp(`^Service ${SERVICE} \\(pid \\d+\\) (?:exited with status|received signal) \\d+`),
      RegExp(`^Sending signal \\d+ to service ${SERVICE} \\(pid \\d+\\)`),
    ],
    lowmemorykiller: [
      /^Kill '(?:social\.everglow\.app|com\.(?:android|google)\.[\w.:]+)' \(\d+\), uid \d+, oom_score_adj -?\d+/,
      /^Kill/,
    ],
    Watchdog: [/^\*\*\* WATCHDOG KILLING SYSTEM PROCESS/, /^\*\*\* GOODBYE!/, /^WAITED_UNTIL_PRE_WATCHDOG/],
  }),
);

const TIME = String.raw`(?<time>\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?)`;
/** `12-28 17:44:20.012 +0000  512  530 I adbd    : message`. The adb server puts `file.cpp:12 ` before the message. */
const LINE = RegExp(
  `^${TIME}(?: [+-]\\d{4})?\\s+(?<pid>\\d+)\\s+\\d+ [VDIWEF] (?<program>\\w+)\\s*: (?:\\w+\\.cpp:\\d+ )?(?<message>.*)$`,
);
/** `adb I 12-28 17:44:20 2345 2350 transport.cpp:12] message`, as an older adb server writes it. */
const OLD_LINE = RegExp(
  `^(?<program>\\w+) [VDIWEF] ${TIME}\\s+(?<pid>\\d+)\\s+\\d+ \\w+\\.cpp:\\d+\\] (?<message>.*)$`,
);

/** The lines of a log that may be public: when, which program, its process id, and a message from the list. */
export const publicLines = (log: string): string[] => {
  const lines: string[] = [];
  let leftOut = 0;
  for (const line of log.split("\n").filter((text) => text.trim() !== "")) {
    const { time, pid, program = "", message = "" } = (LINE.exec(line) ?? OLD_LINE.exec(line))?.groups ?? {};
    const known = MESSAGES.get(program)
      ?.map((pattern) => pattern.exec(message)?.[0])
      .find(Boolean);
    if (known) lines.push(`${time} ${program} (${pid}) ${known}`);
    // Its process id alone tells whether it was restarted.
    else if (program === "adbd") lines.push(`${time} adbd (${pid}) (text left out)`);
    else leftOut += 1;
  }
  return [...lines, `(${leftOut} other lines left out)`];
};

/** The runner's own "out of memory" lines, from `dmesg --time-format iso`. */
export const outOfMemoryLines = (log: string): string[] =>
  log.match(/^[\dT:,.+-]+ Out of memory: Killed process \d+ \([\w.:-]+\)/gm) ?? ["none"];

const SAMPLE_MS = 5000;
/** 15 minutes, a little more than one attempt. */
const MAX_SAMPLES = 180;

/** Notes the runner's memory and load every five seconds, and returns the notes so far. */
const watchMemory = (): (() => string[]) => {
  const samples: string[] = [];
  // A Mac has no /proc. There the list stays empty.
  if (process.platform !== "linux") return () => samples;
  const timer = setInterval(() => {
    const available = /^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync("/proc/meminfo", "utf8"))?.[1];
    const load = os.loadavg().map((value) => value.toFixed(1));
    samples.push(`${new Date().toISOString()} ${Math.round(Number(available) / 1024)} MB free, load ${load.join(" ")}`);
    if (samples.length > MAX_SAMPLES) samples.shift();
  }, SAMPLE_MS);
  timer.unref();
  return () => samples;
};

/** Runs a program and returns what it prints. The error of a failed one holds that too, so never print it. */
const read = (program: string, args: string[], timeout = 60_000): string =>
  execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });

const STABLE_MS = 5000;
const BACK_WITHIN_MS = 120_000;

/** Waits until adb reports the emulator for five seconds in a row, for at most two minutes. */
export const waitUntilBack = async (
  sinceMs: number,
  adb: (args: string[]) => string = (args) => read("adb", args, 5000),
): Promise<"back" | "restarted" | "gone"> => {
  const until = Date.now() + BACK_WITHIN_MS;
  let backSince: number | null = null;
  while (Date.now() < until) {
    try {
      if (adb(["get-state"]).trim() !== "device") backSince = null;
      else if (backSince === null) backSince = Date.now();
      else if (Date.now() - backSince >= STABLE_MS) {
        // Android's logs start again with it, so a crash of the app from before is no longer in them.
        const upMs = Number.parseFloat(adb(["shell", "cat", "/proc/uptime"])) * 1000;
        return upMs >= Date.now() - sinceMs ? "back" : "restarted";
      }
    } catch {
      backSince = null;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return "gone";
};

/** Starts to watch the runner's memory. Call it once, before the first attempt. */
export const androidDeviceLoss = (): DeviceLoss => {
  const memory = watchMemory();
  const section = (title: string, lines: () => string[]): string[] => {
    try {
      return [`== ${title}`, ...lines(), ""];
    } catch (error) {
      return [`== ${title}`, `(could not be read: ${failureCode(error)})`, ""];
    }
  };
  const serverLog = `${process.env.TMPDIR ?? "/tmp"}/adb.${os.userInfo().uid}.log`;
  // Without -b, logcat reads the main, system, crash and kernel logs. The last one has the lines of init.
  const tags = ["adbd", "init", "lowmemorykiller", "Watchdog"].map((tag) => `${tag}:I`);
  return {
    waitUntilBack,
    evidence: () => [
      ...section("adb server", () => publicLines(fs.readFileSync(serverLog, "utf8"))),
      ...section("Emulator", () =>
        publicLines(read("adb", ["logcat", "-d", "-v", "threadtime", "-v", "UTC", "-s", ...tags])),
      ),
      ...section("Runner: out of memory", () =>
        outOfMemoryLines(read("sudo", ["-n", "dmesg", "--time-format", "iso"])),
      ),
      ...section(`Runner: memory and load (${os.cpus().length} cores)`, memory),
    ],
  };
};
