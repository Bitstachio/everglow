import { isApiError, isTimeoutError } from "@/lib/api/errors";

/** Tries after the first one, for a read that can still work. */
const MAX_RETRIES = 2;

/** The longest wait a screen may spend on loading for a rate limit. A longer one shows the error instead. */
const MAX_RATE_LIMIT_WAIT_SECONDS = 10;

const REQUEST_TIMEOUT = 408;
const TOO_MANY_REQUESTS = 429;

/**
 * Whether a failed read is worth another request. A refusal (4xx) is the API's
 * final answer, so it reaches the screen at once. So does a request nothing
 * answered in time: two more would keep the screen waiting for half a minute.
 * A lost connection, a 408 and a server error fail quickly and can pass, and
 * so can a rate limit that ends soon.
 */
export const shouldRetryRead = (failureCount: number, error: unknown): boolean => {
  if (failureCount >= MAX_RETRIES || isTimeoutError(error)) return false;
  if (!isApiError(error) || error.status == null || error.status >= 500) return true;
  if (error.status === TOO_MANY_REQUESTS) return (error.retryAfterSeconds ?? 0) <= MAX_RATE_LIMIT_WAIT_SECONDS;
  return error.status === REQUEST_TIMEOUT;
};

/** 1 s, then 2 s. A rate limit is waited out for as long as the API asks. */
export const readRetryDelay = (failureCount: number, error: unknown): number => {
  const backoff = 1000 * 2 ** failureCount;
  if (!isApiError(error) || error.status !== TOO_MANY_REQUESTS) return backoff;
  return Math.max(backoff, (error.retryAfterSeconds ?? 0) * 1000);
};
