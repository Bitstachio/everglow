import { isApiError } from "@/lib/api/errors";

/**
 * Creates that were sent and may have made an event without the phone hearing
 * so: the details as sent, and the key they went with. Kept outside the form,
 * until the app closes, so the same event typed again in a new form repeats
 * its key and gets the event it already made (docs/event-quotas.md). A key
 * only means something for the account that sent it. `tries` counts the sends
 * that may have made the event, so a refusal of one doesn't settle another.
 */
const unanswered = new Map<string, { requestKey: string; tries: number }>();

export const unansweredKey = (details: string) => unanswered.get(details)?.requestKey;

/** Call before sending: until an answer comes, the event may exist. */
export const createSent = (details: string, requestKey: string) => {
  unanswered.set(details, { requestKey, tries: (unanswered.get(details)?.tries ?? 0) + 1 });
};

/** One send with this key was turned down and made nothing. Others without an answer still may have. */
export const createRefused = (details: string, requestKey: string) => {
  const sent = unanswered.get(details);
  // A late answer about an older key leaves a newer one alone.
  if (!sent || sent.requestKey !== requestKey) return;
  if (sent.tries > 1) unanswered.set(details, { ...sent, tries: sent.tries - 1 });
  else unanswered.delete(details);
};

/** Settled: the event these details made is known, or gone. With a key, only when that key is still the one kept. */
export const createAnswered = (details: string, requestKey?: string) => {
  if (requestKey === undefined || unanswered.get(details)?.requestKey === requestKey) unanswered.delete(details);
};

/** True when the API turned the request down, so that request made nothing. A 5xx may come after the event was made. */
export const isRefusal = (error: unknown) =>
  isApiError(error) && error.status !== undefined && error.status >= 400 && error.status < 500;
