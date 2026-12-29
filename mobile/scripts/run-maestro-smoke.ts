/**
 * Shared CI runner for Maestro login smoke suites (iOS and Android).
 *
 * Runs the configured npm script once, then retries once when the failure is a
 * flake or ambiguous. Clear failures stop immediately. Does not rebuild the app.
 * When adb lost the emulator, the suite runs once more on top of that.
 *
 * Maestro replaces `.maestro/results/report.xml` on every run, and may replace
 * the debug output next to it. Attempt logs and the first attempt's results
 * are staged outside that directory and copied back after the last run so the
 * CI artifact still contains both.
 *
 * Each attempt's result, failure class and duration go to `attempts.json` in
 * the results, to the GitHub job summary, and, when a retry rescued the run,
 * to a `::warning::` annotation (see `maestro-attempt-summary.ts`). A crash of
 * the app, or a failed look for one, fails the run even when a retry passes.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  attemptsRecord,
  crashVerdict,
  phoneNotes,
  rescueWarning,
  summaryMarkdown,
  withArticle,
  type MaestroAttempt,
  type PhoneFindings,
} from "./maestro-attempt-summary";
import {
  classifyMaestroFailure,
  failedHierarchyPaths,
  hierarchyText,
  isLostDevice,
  shouldRetryMaestroFailure,
  type MaestroFailureClass,
} from "./maestro-failure-class";
import { hasInviteLink, sameFlow, secretParts } from "./scrub-maestro-results";

/** What to do when the connection to the phone is lost. */
export type DeviceLoss = {
  /** Waits for the phone. `restarted` when it started again after `sinceMs`. */
  waitUntilBack: (sinceMs: number) => Promise<"back" | "restarted" | "gone">;
  /** What may tell why, in lines that a public file may show. */
  evidence: () => string[];
};

export type MaestroSmokeOptions = {
  npmScript: string;
  suite: string;
  deviceKind: string;
  device?: string;
  runtime?: string;
  artifact?: string;
  /** What happened to the app since the last look, in lines that a public log may show. Throws when it can't look. */
  findCrashes?: () => PhoneFindings;
  /** How long a crash can take to show up. Only the last attempt waits for it: the next one finds what came late. */
  lateCrashMs?: number;
  /** Only for a phone that adb can lose. */
  deviceLoss?: DeviceLoss;
};

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resultsDir = path.join(mobileRoot, ".maestro", "results");
const stagingDir = path.join(mobileRoot, ".maestro", "attempt-staging");
/** Without the one extra attempt after a lost emulator. */
const MAX_ATTEMPTS = 2;
const SECRET_NAMES = ["E2E_EMAIL", "E2E_PASSWORD", "E2E_GUEST_EMAIL", "E2E_GUEST_PASSWORD"];
/** The phone needs a moment to write down a crash. */
const CRASH_REPORT_MS = 5000;
/** Milliseconds Maestro waits for its own driver on the phone. The default is too short for a slow runner. */
const MAESTRO_DRIVER_STARTUP_TIMEOUT = "300000";

const runLoginSmoke = (npmScript: string, logPath: string): Promise<{ code: number; text: string }> =>
  new Promise((resolve) => {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const log = fs.createWriteStream(logPath);
    let text = "";
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      log.end(() => resolve({ code, text }));
    };
    const child = spawn("pnpm", ["run", npmScript], {
      cwd: mobileRoot,
      env: { MAESTRO_DRIVER_STARTUP_TIMEOUT, ...process.env },
      stdio: ["inherit", "pipe", "pipe"],
    });
    const capture = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
      text += chunk.toString();
      stream.write(chunk);
      log.write(chunk);
    };
    if (!child.stdout || !child.stderr) {
      finish(1);
      return;
    }
    child.stdout.on("data", capture(process.stdout));
    child.stderr.on("data", capture(process.stderr));
    child.on("error", (error: NodeJS.ErrnoException) => {
      const message = error.code === "ENOENT" ? "pnpm: command not found" : String(error);
      text += `\n${message}\n`;
      log.write(`\n${message}\n`);
      finish(127);
    });
    child.on("close", (code) => finish(code ?? 1));
  });

/**
 * Maestro debug files (`commands.json`, one per flow) written by this attempt.
 * Earlier attempts' files are older than `sinceMs`, and staged copies are skipped.
 */
const debugCommandFiles = (dir: string, sinceMs: number, depth = 3): string[] => {
  if (depth < 0 || !fs.existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("attempt-")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...debugCommandFiles(full, sinceMs, depth - 1));
    } else if (entry.name === "commands.json" && fs.statSync(full).mtimeMs >= sinceMs) {
      found.push(full);
    }
  }
  return found;
};

/**
 * Text on screen when this attempt's failing command ran, from the screen
 * hierarchy Maestro saved for it. Lines with a secret value (the E2E email typed
 * into the Auth0 form), whole or typed in parts, or with an invite link are left out so they never
 * reach the log.
 */
export const screenTextAtFailure = (dir: string, sinceMs: number, secrets: string[]): string[] => {
  const text = new Set<string>();
  for (const file of debugCommandFiles(dir, sinceMs)) {
    try {
      const hidden = secrets.filter(Boolean).flatMap(secretParts);
      for (const relative of failedHierarchyPaths(JSON.parse(fs.readFileSync(file, "utf8")))) {
        const root = JSON.parse(fs.readFileSync(path.join(path.dirname(file), relative), "utf8")) as unknown;
        for (const line of hierarchyText(root)) {
          if (!hasInviteLink(line) && !hidden.some((part) => line.includes(part))) text.add(line);
        }
      }
    } catch {
      // A missing or truncated debug file, or a secret too short to look for, only
      // costs the screen text, not the classification.
    }
  }
  return [...text];
};

/** The label of the step in `join-paste-invalid.yaml` that opens the invite link again. */
export const SECOND_OPENING = "Open the invite link a second time";

/** Whether this attempt had to open the invite link twice. Maestro lists only the steps that ran. */
export const neededSecondOpening = (dir: string, sinceMs: number): boolean =>
  debugCommandFiles(dir, sinceMs).some((file) => {
    try {
      const steps = JSON.parse(fs.readFileSync(file, "utf8")) as {
        command?: { openLinkCommand?: { label?: string } };
      }[];
      return steps.some(({ command }) => command?.openLinkCommand?.label === SECOND_OPENING);
    } catch {
      return false;
    }
  });

/** Why a look failed, as a code only. The error itself can hold all that the command printed, also in its message. */
export const failureCode = (error: unknown): string => {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (typeof code === "string" && /^[A-Z_]+$/.test(code)) return code;
  return typeof status === "number" ? `exit code ${status}` : "no code";
};

/** Looks every second until there is a crash or the time is over. */
export const lookForCrashes = async (
  attempt: number,
  find: () => PhoneFindings,
  waitMs: number,
): Promise<PhoneFindings & { crashCheckFailed?: string }> => {
  const until = Date.now() + waitMs;
  let freezes = 0;
  try {
    for (;;) {
      const found = find();
      freezes += found.freezes;
      if (found.crashes.length > 0 || Date.now() >= until) {
        console.log(`Everglow in attempt ${attempt}: ${found.crashes.length} crashes, ${freezes} times not responding`);
        for (const crash of found.crashes) console.error(crash.join("\n"));
        return { crashes: found.crashes, freezes };
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } catch (error) {
    const crashCheckFailed = failureCode(error);
    console.error(`Could not look for crashes of Everglow in attempt ${attempt} (${crashCheckFailed}).`);
    return { crashes: [], freezes, crashCheckFailed };
  }
};

/** Whether the flow that failed in this attempt failed because adb lost the phone. */
export const lostDevice = (dir: string, sinceMs: number): boolean => {
  const reportPath = path.join(dir, "report.xml");
  try {
    if (fs.statSync(reportPath).mtimeMs < sinceMs) return false;
    const report = fs.readFileSync(reportPath, "utf8");
    const failed = [
      ...report.matchAll(
        /<testcase [^>]*\bname="([^"]*)"[^>]*>(?:(?!<\/testcase>)[\s\S])*?<failure>([\s\S]*?)<\/failure>/g,
      ),
    ];
    if (failed.length !== 1) return false;
    const [, flow, failure] = failed[0];
    const file = debugCommandFiles(dir, sinceMs).find((name) => sameFlow(path.basename(path.dirname(name)), flow));
    return file !== undefined && isLostDevice(JSON.parse(fs.readFileSync(file, "utf8")), failure);
  } catch {
    // Without the files there is no proof, so it counts as any other failure.
    return false;
  }
};

const failureText = (stdio: string, screenText: string[]): string => {
  const reportPath = path.join(resultsDir, "report.xml");
  const report = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, "utf8") : "";
  return `${stdio}\n${report}\n${screenText.join("\n")}`;
};

/** Drop attempt artifacts from a previous local run so this run's copies are the only ones. */
const clearPreviousAttemptArtifacts = (): void => {
  if (!fs.existsSync(resultsDir)) return;
  for (const name of fs.readdirSync(resultsDir)) {
    if (!name.startsWith("attempt-")) continue;
    fs.rmSync(path.join(resultsDir, name), { recursive: true, force: true });
  }
};

const snapshotResults = (dest: string): void => {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  if (!fs.existsSync(resultsDir)) return;
  for (const entry of fs.readdirSync(resultsDir, { withFileTypes: true })) {
    if (entry.name.startsWith("attempt-")) continue;
    fs.cpSync(path.join(resultsDir, entry.name), path.join(dest, entry.name), { recursive: true });
  }
};

const publishStaging = (): void => {
  if (!fs.existsSync(stagingDir)) return;
  fs.mkdirSync(resultsDir, { recursive: true });
  for (const entry of fs.readdirSync(stagingDir, { withFileTypes: true })) {
    const target = path.join(resultsDir, entry.name);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(path.join(stagingDir, entry.name), target, { recursive: true });
  }
};

/**
 * Writes `attempts.json`, the job summary and the rescue warning. Failures here
 * are logged but never change the smoke's result.
 */
const recordAttempts = (options: MaestroSmokeOptions, attempts: MaestroAttempt[]): void => {
  if (attempts.length === 0) return;
  const run = {
    suite: options.suite,
    deviceKind: options.deviceKind,
    device: options.device || undefined,
    runtime: options.runtime || undefined,
    artifact: options.artifact || undefined,
    attempts,
  };
  try {
    fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, "attempts.json"), `${JSON.stringify(attemptsRecord(run), null, 2)}\n`);
    const warning = rescueWarning(attempts, run.artifact, options.suite);
    if (warning) console.log(warning);
    for (const note of phoneNotes(attempts, options.suite)) console.log(note);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(run));
  } catch (error) {
    console.error("Failed to record Maestro attempts:", error);
  }
};

export const runMaestroSmoke = async (options: MaestroSmokeOptions): Promise<void> => {
  let exitCode = 1;
  const attempts: MaestroAttempt[] = [];
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });
  clearPreviousAttemptArtifacts();
  let firstFailureClass: MaestroFailureClass | null = null;
  let losses = 0;
  try {
    for (let attempt = 1; ; attempt++) {
      console.log(`Maestro login smoke attempt ${attempt}`);
      // Whole seconds: some file systems store coarse mtimes.
      const startedMs = Math.floor(Date.now() / 1000) * 1000;
      const result = await runLoginSmoke(options.npmScript, path.join(stagingDir, `attempt-${attempt}.log`));
      const durationMs = Date.now() - startedMs;
      exitCode = result.code;
      const secondOpening = neededSecondOpening(resultsDir, startedMs);
      const phone = async (last: boolean) =>
        options.findCrashes &&
        lookForCrashes(attempt, options.findCrashes, (last && options.lateCrashMs) || CRASH_REPORT_MS);
      if (exitCode === 0) {
        attempts.push({
          attempt,
          passed: true,
          failureClass: null,
          durationMs,
          retried: false,
          secondOpening,
          ...(await phone(true)),
        });
        if (firstFailureClass !== null) {
          console.log(
            `Maestro login smoke passed on attempt ${attempt} after ${withArticle(firstFailureClass)} failure.`,
          );
        }
        return;
      }
      const secrets = SECRET_NAMES.map((name) => process.env[name] ?? "");
      const screenText = screenTextAtFailure(resultsDir, startedMs, secrets);
      if (screenText.length > 0) {
        console.error(`Screen at failure (attempt ${attempt}): ${screenText.join(" | ").slice(0, 600)}`);
      }
      const lost = options.deviceLoss !== undefined && lostDevice(resultsDir, startedMs);
      const failureClass = lost ? "lost-device" : classifyMaestroFailure(failureText(result.text, screenText));
      if (firstFailureClass === null) firstFailureClass = failureClass;
      let retry: boolean;
      let findings: Awaited<ReturnType<typeof phone>>;
      if (lost && options.deviceLoss) {
        losses += 1;
        const state = await options.deviceLoss.waitUntilBack(startedMs);
        console.error(`adb lost the emulator in attempt ${attempt}. Now it is: ${state}`);
        fs.writeFileSync(
          path.join(stagingDir, `attempt-${attempt}-device-lost.log`),
          `${options.deviceLoss.evidence().join("\n")}\n`,
        );
        findings = await phone(true);
        const appIsFine = findings?.crashes.length === 0 && !findings.crashCheckFailed;
        retry = state === "back" && losses === 1 && appIsFine;
      } else {
        // The repeat after a lost emulator doesn't use up the retry.
        retry = shouldRetryMaestroFailure(failureClass, attempt - losses, MAX_ATTEMPTS);
        findings = await phone(!retry);
      }
      attempts.push({ attempt, passed: false, failureClass, durationMs, retried: retry, secondOpening, ...findings });
      if (retry) {
        console.error(
          `Maestro login smoke attempt ${attempt} failed (${failureClass}). Retrying once without rebuilding.`,
        );
        snapshotResults(path.join(stagingDir, `attempt-${attempt}`));
        continue;
      }
      const why = failureClass === "clear" || lost ? " Not retrying." : "";
      console.error(`Maestro login smoke attempt ${attempt} failed (${failureClass}).${why}`);
      return;
    }
  } finally {
    try {
      publishStaging();
    } catch (error) {
      console.error("Failed to keep Maestro attempt logs:", error);
      exitCode = 1;
    }
    fs.rmSync(stagingDir, { recursive: true, force: true });
    recordAttempts(options, attempts);
    if (crashVerdict(attempts) !== null) exitCode = 1;
    process.exitCode = exitCode;
  }
};
