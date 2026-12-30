/** Twice the longest time in the logs we have (7 s), and half of what Maestro waits for a page that hangs (30 s). */
const LONGEST_LOSS = 15;
const DAY = 24 * 60 * 60;

/** The time a line of Maestro's log starts with, in seconds. */
const timeOf = (line: string): number => {
  const [, hours, minutes, seconds] = /^(\d\d):(\d\d):(\d\d\.\d{3}) /.exec(line) ?? [];
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
};

/**
 * Maestro sometimes closes its own connection to Chrome before its question is sent, and then the step fails:
 * https://github.com/mobile-dev-inc/Maestro/issues/3775. True only when that was the first failure in its log.
 * A page that hangs leaves the same words, but only after 30 seconds. That is a real failure.
 */
export const lostChrome = (log: string): boolean => {
  const [untilFailure = "", failure = ""] = /^[^]*?(?:CommandFailed|NullPointerException): (.*)/.exec(log) ?? [];
  if (!/^(?:null cannot be cast|No message with id)/.test(failure)) return false;
  if (!/No message with id \d+/.test(untilFailure)) return false;
  const waits: number[] = [];
  let before = NaN;
  for (const line of untilFailure.split("\n")) {
    const time = timeOf(line);
    if (/Failed to execute JS|CommandFailed: No message/.test(line)) waits.push((time - before + DAY) % DAY);
    if (!Number.isNaN(time)) before = time;
  }
  // Without a readable time the wait is NaN, which is never below the limit.
  return waits.length > 0 && waits.every((wait) => wait < LONGEST_LOSS);
};
