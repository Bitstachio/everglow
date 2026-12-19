import { isApiError } from "@/lib/api/errors";

/**
 * Creates that were sent and may have made an event without the phone hearing
 * so: the details as sent, and the key they went with. Kept outside the form,
 * until the app closes, so the same event typed again in a new form repeats
 * its key and gets the event it already made (docs/event-quotas.md). A key
 * only means something for the account that sent it.
 */
const unanswered = new Map<string, string>();

export const unansweredKey = (details: string) => unanswered.get(details);

/** Call before sending: until an answer comes, the event may exist. */
export const createSent = (details: string, requestKey: string) => {
  unanswered.set(details, requestKey);
};

/** Settled: the event these details made is known, or gone, or was never made. */
export const createAnswered = (details: string) => {
  unanswered.delete(details);
};

/** True when the API turned the request down, so that request made nothing. A 5xx may come after the event was made. */
export const isRefusal = (error: unknown) =>
  isApiError(error) && error.status !== undefined && error.status >= 400 && error.status < 500;
