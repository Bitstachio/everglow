import { createHash } from "crypto";

/**
 * What a log line names an invite by. An invite token works like a password
 * (anyone holding it can join the event), so logs never carry it; its SHA-256
 * still tells two requests for the same invite apart from two different ones,
 * and matches between the access log's URL and a 404's `errorReason`.
 */
export const inviteTokenHash = (token: string): string => createHash("sha256").update(token).digest("hex");

const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * A request URL fit for the logs: an invite token in the path becomes
 * `sha256:<hash>` (the same hash as `inviteTokenHash`, of the token as the
 * route receives it). Query strings are omitted; other path segments stay as they are.
 */
export const redactUrl = (url: string): string => {
  let beforePrevious = "";
  let previous = "";
  return url.split("?", 1)[0].replace(/[^/]+/g, (segment) => {
    const value = decoded(segment);
    const result = beforePrevious === "events" && previous === "invites" ? `sha256:${inviteTokenHash(value)}` : segment;
    beforePrevious = previous;
    previous = value.toLowerCase();
    return result;
  });
};
