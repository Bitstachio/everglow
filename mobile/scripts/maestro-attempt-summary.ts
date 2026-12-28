/**
 * Records what each phone test attempt did, so a run that passed only
 * on its retry stays visible after the log scrolls away.
 *
 * `scripts/run-maestro-login-ios.ts` uses these to write the GitHub job summary,
 * `attempts.json` in the results artifact, and a `::warning::` annotation when
 * a retry rescued the run. Annotations stay on the run and can be queried with
 * the checks API (see `mobile/docs/mac-smoke.md`).
 */

import type { MaestroFailureClass } from "./maestro-failure-class";

export type MaestroAttempt = {
  /** 1-based */
  attempt: number;
  passed: boolean;
  /** null when the attempt passed */
  failureClass: MaestroFailureClass | null;
  durationMs: number;
  /** whether another attempt followed this one */
  retried: boolean;
};

export type MaestroRun = {
  /** Human-readable workflow name used in the job summary and warning title (defaults to "Phone test: iPhone"). */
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

/**
 * The failure class of the attempt a later pass recovered from, or null when
 * the first attempt passed, the run failed, or it never retried. A clear
 * failure is never retried, so it can never be a rescued flake.
 */
const rescuedFrom = (attempts: MaestroAttempt[]): MaestroFailureClass | null => {
  const last = attempts[attempts.length - 1];
  if (!last?.passed || attempts.length < 2) return null;
  return attempts[0].failureClass;
};

/** "a flake" or "an ambiguous", for a sentence about a failure. */
const withArticle = (failureClass: MaestroFailureClass, text: string = failureClass): string =>
  `${failureClass === "ambiguous" ? "an" : "a"} ${text}`;

const outcome = (attempts: MaestroAttempt[]): "passed" | "passed after retry" | "failed" => {
  const last = attempts[attempts.length - 1];
  if (!last?.passed) return "failed";
  return attempts.length > 1 ? "passed after retry" : "passed";
};

const attemptResult = (attempt: MaestroAttempt): string => {
  if (attempt.passed) return "passed";
  const next = attempt.retried ? "retried" : attempt.failureClass === "clear" ? "not retried" : "no retries left";
  return `failed (${attempt.failureClass}), ${next}`;
};

/**
 * One line for a `::warning::` annotation when a retry rescued the run.
 * GitHub reads `%3A` in the title as a colon; a plain one could end the title.
 */
const rescueWarning = (attempts: MaestroAttempt[], artifact?: string, suite = "Phone test: iPhone"): string | null => {
  const from = rescuedFrom(attempts);
  if (from === null) return null;
  const where = artifact ? ` Attempt 1 is in attempt-1/ of the ${artifact} artifact.` : "";
  return `::warning title=${suite.replaceAll(":", "%3A")} retry::Login smoke passed on attempt ${attempts.length} after ${withArticle(from)} failure.${where}`;
};

/**
 * GitHub-flavoured Markdown for `$GITHUB_STEP_SUMMARY`.
 */
const summaryMarkdown = ({
  suite = "Phone test: iPhone",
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
  lines.push("", "| Attempt | Result | Duration |", "| ------- | ------ | -------- |");
  for (const attempt of attempts) {
    lines.push(`| ${attempt.attempt} | ${attemptResult(attempt)} | ${formatDuration(attempt.durationMs)} |`);
  }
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

export { attemptsRecord, formatDuration, rescueWarning, rescuedFrom, summaryMarkdown, withArticle };
