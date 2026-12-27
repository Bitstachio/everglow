/**
 * In production an error page gets nothing of a server's error but its `digest`, which Next.js leaves alone when there is
 * one already. So this carries how long to wait.
 */
const START = "TOO_MANY_REQUESTS:";

/** The API counts by the minute. */
const DEFAULT_WAIT = 60;

export const digestOf = (retryAfter: number | null) => `${START}${retryAfter ?? DEFAULT_WAIT}`;

/** What an error page says: when to try again if the API was asked too often, or else `otherwise`. */
export const describeLoadError = (error: unknown, otherwise: string) => {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : "";
  if (!digest.startsWith(START)) return otherwise;
  const minutes = Math.ceil(Number(digest.slice(START.length)) / 60) || 1;
  return `Too many requests in a short time. Try again in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`;
};
