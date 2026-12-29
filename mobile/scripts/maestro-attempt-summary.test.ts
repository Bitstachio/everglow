import {
  attemptsRecord,
  crashVerdict,
  formatDuration,
  phoneNotes,
  rescueWarning,
  rescuedFrom,
  summaryMarkdown,
  type MaestroAttempt,
} from "./maestro-attempt-summary";

const pass = (attempt: number, durationMs = 90_000) => ({
  attempt,
  passed: true,
  failureClass: null,
  durationMs,
  retried: false,
});
const fail = (
  attempt: number,
  failureClass: "flake" | "ambiguous" | "clear",
  retried: boolean,
  durationMs = 75_000,
) => ({
  attempt,
  passed: false,
  failureClass,
  durationMs,
  retried,
});

const run = (attempts: MaestroAttempt[]) => ({
  device: "iPhone 17",
  runtime: "iOS 26.5",
  artifact: "maestro-login-ios-42",
  attempts,
});

test("formats durations in minutes and seconds", () => {
  expect(formatDuration(0)).toBe("0s");
  expect(formatDuration(42_400)).toBe("42s");
  expect(formatDuration(125_000)).toBe("2m 5s");
});

test("records nothing as a flake when the first attempt passes", () => {
  const attempts = [pass(1)];
  expect(rescuedFrom(attempts)).toBeNull();
  expect(rescueWarning(attempts, "maestro-login-ios-42")).toBeNull();
  expect(attemptsRecord(run(attempts))).toMatchObject({ outcome: "passed", rescuedFrom: null });
  expect(summaryMarkdown(run(attempts))).not.toContain("Rescued");
});

test("warns when a retry rescued the run, naming the first failure class", () => {
  const attempts = [fail(1, "flake", true), pass(2)];
  expect(rescuedFrom(attempts)).toBe("flake");
  expect(rescueWarning(attempts, "maestro-login-ios-42")).toBe(
    "::warning title=Smoke test%3A iOS retry::Login smoke passed on attempt 2 after a flake failure. Attempt 1 is in attempt-1/ of the maestro-login-ios-42 artifact.",
  );
  expect(attemptsRecord(run(attempts))).toMatchObject({ outcome: "passed after retry", rescuedFrom: "flake" });
});

test("counts an ambiguous first failure that a retry fixed", () => {
  const attempts = [fail(1, "ambiguous", true), pass(2)];
  expect(rescuedFrom(attempts)).toBe("ambiguous");
  expect(rescueWarning(attempts)).toContain("after an ambiguous failure.");
  expect(summaryMarkdown(run(attempts))).toContain("after an `ambiguous` failure.");
});

test("does not count a clear failure as a flake", () => {
  const attempts = [fail(1, "clear", false)];
  expect(rescuedFrom(attempts)).toBeNull();
  expect(rescueWarning(attempts)).toBeNull();
  expect(summaryMarkdown(run(attempts))).toContain("| 1 | failed (clear), not retried | 1m 15s |");
  expect(attemptsRecord(run(attempts)).outcome).toBe("failed");
});

test("does not warn when both attempts failed", () => {
  const attempts = [fail(1, "flake", true), fail(2, "ambiguous", false)];
  expect(rescueWarning(attempts)).toBeNull();
  expect(summaryMarkdown(run(attempts))).toContain("| 2 | failed (ambiguous), no retries left |");
});

test("writes the device, artifact and one row per attempt to the job summary", () => {
  expect(summaryMarkdown(run([fail(1, "flake", true, 61_000), pass(2, 95_000)]))).toBe(
    [
      "## Smoke test: iOS",
      "",
      "**Result:** passed after retry",
      "",
      "- Simulator: iPhone 17 on iOS 26.5",
      "- Results artifact: `maestro-login-ios-42`",
      "- Rescued by a retry after a `flake` failure. Investigate it as a flake.",
      "",
      "| Attempt | Result | Duration |",
      "| ------- | ------ | -------- |",
      "| 1 | failed (flake), retried | 1m 1s |",
      "| 2 | passed | 1m 35s |",
      "",
    ].join("\n"),
  );
});

test("still summarizes when the workflow did not say which device ran", () => {
  const markdown = summaryMarkdown({ attempts: [pass(1)] });
  expect(markdown).toContain("- Simulator: unknown on unknown runtime");
  expect(markdown).not.toContain("Results artifact");
});

test("uses the Android names when suite and deviceKind are provided", () => {
  const attempts = [fail(1, "flake", true, 50_000), pass(2, 80_000)];
  expect(rescueWarning(attempts, "maestro-login-android-99", "Smoke test: Android")).toBe(
    "::warning title=Smoke test%3A Android retry::Login smoke passed on attempt 2 after a flake failure. Attempt 1 is in attempt-1/ of the maestro-login-android-99 artifact.",
  );
  const markdown = summaryMarkdown({
    suite: "Smoke test: Android",
    deviceKind: "Emulator",
    device: "pixel_7",
    runtime: "Android API 35",
    artifact: "maestro-login-android-99",
    attempts,
  });
  expect(markdown).toContain("## Smoke test: Android");
  expect(markdown).toContain("- Emulator: pixel_7 on Android API 35");
});

test("a crash fails the run even when the retry passed, and is not a rescued flake", () => {
  const attempts = [{ ...fail(1, "ambiguous", true), crashes: [["EXC_CRASH SIGABRT", "Everglow: main"]] }, pass(2)];
  expect(rescueWarning(attempts)).toBeNull();
  expect(attemptsRecord(run(attempts)).outcome).toBe("failed");
  expect(summaryMarkdown(run(attempts))).toContain(
    "**Everglow crashed**\n\n```text\nEXC_CRASH SIGABRT\nEverglow: main\n```",
  );
  expect(phoneNotes(attempts)).toEqual([
    "::error title=Smoke test%3A iOS crash::Everglow crashed (1). The run fails even if a later attempt passed.",
  ]);
});

test("a crash in an attempt that passed fails the run too", () => {
  const attempts = [{ ...pass(1), crashes: [["EXC_CRASH SIGABRT"]] }];
  expect(attemptsRecord(run(attempts)).outcome).toBe("failed");
  expect(summaryMarkdown(run(attempts))).toContain("| 1 | passed, but the app crashed |");
});

test("notes each attempt that had to open the invite link twice", () => {
  const attempts = [{ ...pass(1), secondOpening: true }];
  expect(phoneNotes(attempts)).toEqual([
    "::warning title=Smoke test%3A iOS second opening::Attempt 1 had to open the invite link a second time.",
  ]);
  expect(phoneNotes([pass(1)])).toEqual([]);
});

test("says that the crash check didn't work instead of passed", () => {
  const attempts = [fail(1, "flake", true), { ...pass(2), crashCheckFailed: "exit code 1" }];
  const why = "The crash check didn't work in attempt 2 (exit code 1), so a crash may have been missed.";
  expect(attemptsRecord(run(attempts))).toMatchObject({ outcome: "failed", rescuedFrom: null });
  expect(rescueWarning(attempts)).toBeNull();
  expect(summaryMarkdown(run(attempts))).toContain(`**Result:** failed`);
  expect(summaryMarkdown(run(attempts))).toContain(`- ${why}\n`);
  expect(summaryMarkdown(run(attempts))).toContain("| 2 | passed, but the crash check didn't work |");
  expect(phoneNotes(attempts)).toEqual([`::error title=Smoke test%3A iOS crash::${why}`]);
});

test("only warns when Everglow stopped responding and the retry passed", () => {
  const attempts = [{ ...fail(1, "ambiguous", true), freezes: 1 }, pass(2)];
  expect(crashVerdict(attempts)).toBeNull();
  expect(attemptsRecord(run(attempts)).outcome).toBe("passed after retry");
  expect(summaryMarkdown(run(attempts))).toContain("- Everglow stopped responding in attempt 1. The retry passed.\n");
  expect(phoneNotes(attempts, "Smoke test: Android")).toEqual([
    "::warning title=Smoke test%3A Android not responding::Everglow stopped responding in attempt 1. The retry passed.",
  ]);
});

test("names not responding as the likely reason when the last attempt failed", () => {
  const attempts = [fail(1, "ambiguous", true), { ...fail(2, "ambiguous", false), freezes: 2 }];
  expect(summaryMarkdown(run(attempts))).toContain(
    "- Everglow stopped responding in attempt 2. This is the likely reason that the attempt failed.\n",
  );
});

test("warns each time the emulator was lost, whatever came after it", () => {
  const lost = { ...fail(1, "ambiguous", true), failureClass: "lost-device" as const };
  const again = { ...lost, attempt: 2, retried: false };
  const where = "See attempt-1-device-lost.log in the results.";

  expect(phoneNotes([lost, pass(2)], "Smoke test: Android")).toEqual([
    `::warning title=Smoke test%3A Android device lost::The connection to the emulator was lost in attempt 1. The whole suite ran once more. ${where}`,
  ]);
  expect(phoneNotes([lost, again])).toHaveLength(2);
  expect(summaryMarkdown(run([lost, again]))).toContain("| 2 | failed (lost-device), not retried |");
  expect(attemptsRecord(run([lost, pass(2)]))).toMatchObject({
    outcome: "passed after retry",
    rescuedFrom: "lost-device",
  });
});
