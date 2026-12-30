/**
 * Records what each smoke test attempt did, so a run that passed only
 * on its retry stays visible after the log scrolls away.
 *
 * `scripts/run-maestro-login-ios.ts` uses these to write the GitHub job summary,
 * `attempts.json` in the results artifact, and a `::warning::` annotation when
 * a retry rescued the run. Annotations stay on the run and can be queried with
 * the checks API (see `mobile/docs/smoke-tests.md`).
 */

import type { MaestroFailureClass } from "./maestro-failure-class";

/** What the phone wrote down about the app. */
export type PhoneFindings = {
  /** One entry per crash: the error type, then the top lines of the code. */
  crashes: string[][];
  /** How often the app stopped responding (Android only). */
  freezes: number;
};

export type MaestroAttempt = Partial<PhoneFindings> & {
  /** 1-based */
  attempt: number;
  passed: boolean;
  /** null when the attempt passed */
  failureClass: MaestroFailureClass | null;
  durationMs: number;
  /** whether another attempt followed this one */
  retried: boolean;
  /** Why the look for crashes failed, as a code. Left out when it worked. */
  crashCheckFailed?: string;
  /** The invite link had to be opened twice, because the phone stayed on its home screen. */
  secondOpening?: boolean;
};

export type MaestroRun = {
  /** Human-readable workflow name used in the job summary and warning title (defaults to "Smoke test: iOS"). */
  suite?: string;
  /** Label for the device line in the job summary (defaults to "Simulator"). */
  deviceKind?: string;
  device?: string;
  runtime?: string;
  artifact?: string;
  attempts: MaestroAttempt[];
};

const formatDuration = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
};

const crashesIn = (attempts: MaestroAttempt[]): string[][] => attempts.flatMap(({ crashes }) => crashes ?? []);

/** Why the crash check fails the run, whatever the flows did, or null when it doesn't. */
const crashVerdict = (attempts: MaestroAttempt[]): string | null => {
  const crashes = crashesIn(attempts).length;
  if (crashes > 0) return `Everglow crashed (${crashes}). The run fails even if a later attempt passed.`;
  const failed = attempts.find(({ crashCheckFailed }) => crashCheckFailed);
  if (!failed) return null;
  return `The crash check didn't work in attempt ${failed.attempt} (${failed.crashCheckFailed}), so a crash may have been missed.`;
};

/** One sentence per attempt in which the app stopped responding. GitHub's emulator is sometimes slow enough for that. */
const freezeNotes = (attempts: MaestroAttempt[]): string[] =>
  attempts
    .filter(({ freezes }) => freezes)
    .map(({ attempt, passed }) => {
      const after = passed
        ? "The attempt still passed."
        : attempts[attempts.length - 1].passed
          ? "The retry passed."
          : "This is the likely reason that the attempt failed.";
      return `Everglow stopped responding in attempt ${attempt}. ${after}`;
    });

/**
 * The failure class of the attempt a later pass recovered from, or null when
 * the first attempt passed, the run failed, or it never retried. A clear
 * failure is never retried, so it can never be a rescued flake.
 */
const rescuedFrom = (attempts: MaestroAttempt[]): MaestroFailureClass | null => {
  const last = attempts[attempts.length - 1];
  if (!last?.passed || attempts.length < 2 || crashVerdict(attempts) !== null) return null;
  return attempts[0].failureClass;
};

/** "a flake" or "an ambiguous", for a sentence about a failure. */
const withArticle = (failureClass: MaestroFailureClass, text: string = failureClass): string =>
  `${failureClass === "ambiguous" ? "an" : "a"} ${text}`;

const outcome = (attempts: MaestroAttempt[]): "passed" | "passed after retry" | "failed" => {
  const last = attempts[attempts.length - 1];
  if (!last?.passed || crashVerdict(attempts) !== null) return "failed";
  return attempts.length > 1 ? "passed after retry" : "passed";
};

const attemptResult = (attempt: MaestroAttempt): string => {
  if (attempt.passed) {
    if (attempt.crashes?.length) return "passed, but the app crashed";
    return attempt.crashCheckFailed ? "passed, but the crash check didn't work" : "passed";
  }
  const next = attempt.retried
    ? "retried"
    : ["clear", "lost-device"].includes(attempt.failureClass ?? "")
      ? "not retried"
      : "no retries left";
  return `failed (${attempt.failureClass}), ${next}`;
};

/**
 * One line for a `::warning::` annotation when a retry rescued the run.
 * GitHub reads `%3A` in the title as a colon; a plain one could end the title.
 */
const rescueWarning = (attempts: MaestroAttempt[], artifact?: string, suite = "Smoke test: iOS"): string | null => {
  const from = rescuedFrom(attempts);
  if (from === null) return null;
  const where = artifact ? ` Attempt 1 is in attempt-1/ of the ${artifact} artifact.` : "";
  return `::warning title=${suite.replaceAll(":", "%3A")} retry::Login smoke passed on attempt ${attempts.length} after ${withArticle(from)} failure.${where}`;
};

/** One sentence per attempt in which adb lost the emulator. */
const lostDeviceNotes = (attempts: MaestroAttempt[]): string[] =>
  attempts
    .filter(({ failureClass }) => failureClass === "lost-device")
    .map(({ attempt, retried }) => {
      const after = retried ? "The whole suite ran once more." : "The suite did not run again.";
      return `The connection to the emulator was lost in attempt ${attempt}. ${after} See attempt-${attempt}-device-lost.log in the results.`;
    });

/** Annotations: an error when the crash check fails the run, and a warning for each lost device, freeze and second opening. */
const phoneNotes = (attempts: MaestroAttempt[], suite = "Smoke test: iOS"): string[] => {
  const title = suite.replaceAll(":", "%3A");
  const verdict = crashVerdict(attempts);
  return [
    ...(verdict === null ? [] : [`::error title=${title} crash::${verdict}`]),
    ...lostDeviceNotes(attempts).map((note) => `::warning title=${title} device lost::${note}`),
    ...freezeNotes(attempts).map((note) => `::warning title=${title} not responding::${note}`),
    ...attempts
      .filter(({ secondOpening }) => secondOpening)
      .map(
        ({ attempt }) =>
          `::warning title=${title} second opening::Attempt ${attempt} had to open the invite link a second time.`,
      ),
  ];
};

/**
 * GitHub-flavoured Markdown for `$GITHUB_STEP_SUMMARY`.
 */
const summaryMarkdown = ({
  suite = "Smoke test: iOS",
  deviceKind = "Simulator",
  device,
  runtime,
  artifact,
  attempts,
}: MaestroRun): string => {
  const lines = [
    `## ${suite}`,
    "",
    `**Result:** ${outcome(attempts)}`,
    "",
    `- ${deviceKind}: ${device ?? "unknown"} on ${runtime ?? "unknown runtime"}`,
  ];
  if (artifact) lines.push(`- Results artifact: \`${artifact}\``);
  const from = rescuedFrom(attempts);
  if (from !== null)
    lines.push(`- Rescued by a retry after ${withArticle(from, `\`${from}\``)} failure. Investigate it as a flake.`);
  const verdict = crashVerdict(attempts);
  if (verdict !== null) lines.push(`- ${verdict}`);
  lines.push(...[...lostDeviceNotes(attempts), ...freezeNotes(attempts)].map((note) => `- ${note}`));
  lines.push("", "| Attempt | Result | Duration |", "| ------- | ------ | -------- |");
  for (const attempt of attempts) {
    lines.push(`| ${attempt.attempt} | ${attemptResult(attempt)} | ${formatDuration(attempt.durationMs)} |`);
  }
  for (const crash of crashesIn(attempts)) lines.push("", "**Everglow crashed**", "", "```text", ...crash, "```");
  return `${lines.join("\n")}\n`;
};

/**
 * The machine-readable record kept as `attempts.json` in the results artifact.
 */
const attemptsRecord = ({ device, runtime, artifact, attempts }: MaestroRun) => ({
  outcome: outcome(attempts),
  rescuedFrom: rescuedFrom(attempts),
  device: device ?? null,
  runtime: runtime ?? null,
  artifact: artifact ?? null,
  attempts,
});

export {
  attemptsRecord,
  crashVerdict,
  formatDuration,
  phoneNotes,
  rescueWarning,
  rescuedFrom,
  summaryMarkdown,
  withArticle,
};
