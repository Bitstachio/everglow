/**
 * Maestro sometimes closes its own connection to Chrome before its question is sent, and then the step fails:
 * https://github.com/mobile-dev-inc/Maestro/issues/3775. True only when that was the first failure in its log.
 */
export const lostChrome = (log: string): boolean => {
  const failure = /(?:CommandFailed|NullPointerException): (.*)/.exec(log)?.[1] ?? "";
  return /No message with id \d+/.test(log) && /^(?:null cannot be cast|No message with id)/.test(failure);
};
