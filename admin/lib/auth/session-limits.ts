import type { SessionData } from "@auth0/nextjs-auth0/types";

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** In seconds, as the library counts. */
export const IDLE_LIMIT = HOUR;
export const TOTAL_LIMIT = 12 * HOUR;

/** The most that renewing less often may take off the idle hour. It never adds to it. */
const RENEW_AFTER = 5 * MINUTE;

/**
 * Whether to restart the idle hour now. Not on every request: a new cookie makes Next.js draw the page again after a
 * server action, and makes the browser load every page the sidebar links to again.
 */
export const isRenewalDue = ({ exp, internal }: SessionData): boolean => {
  // The library keeps the time a session ends inside its cookie, but doesn't promise it.
  if (typeof exp !== "number") return true;
  const now = Math.floor(Date.now() / 1000);
  const end = internal.createdAt + TOTAL_LIMIT;
  const renewed = Math.min(now + IDLE_LIMIT, end);
  // The last renewal reaches the end exactly. After that there is nothing left to gain.
  if (renewed === end) return exp !== end;
  // Either way: a cookie made under longer limits is cut to these.
  return Math.abs(renewed - exp) >= RENEW_AFTER;
};
