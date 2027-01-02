import type { LastStaffChangeDto } from "@/lib/api/generated";
import { digestOf } from "@/lib/api/too-many-requests";

type ApiErrorOptions = {
  /** The API's own code, such as PLATFORM_MODERATOR_ONLY, or one of ours when it gave no usable answer. */
  code: string;
  /** Null when no answer came back at all. */
  status: number | null;
  /** Seconds to wait before asking again, when the API said so. */
  retryAfter?: number | null;
  /** For CHANGED_SINCE_SHOWN: which moderator changed it and when, if the API is sure. */
  lastChange?: LastStaffChangeDto | null;
};

/** A failed API call. Holds a code and a status only: it reaches the server log, so never a token or a response. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly retryAfter: number | null;
  /** A function, because it names someone, and a log writes out everything else. */
  readonly getLastChange: () => LastStaffChangeDto | null;
  /** For an error page. Next.js makes one for every other error. */
  readonly digest?: string;

  constructor({ code, status, retryAfter = null, lastChange = null }: ApiErrorOptions) {
    super(`Everglow API request failed: ${code} (${status ?? "no answer"})`);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
    this.getLastChange = () => lastChange;
    if (status === 429) this.digest = digestOf(retryAfter);
  }
}
