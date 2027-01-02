import { HttpStatus } from "@nestjs/common";
import type { ApiErrorDefinition } from "src/common/errors/api-error.types";
import { REPORT_DAILY_LIMIT_WINDOW_HOURS } from "./moderation.constants";

/** Reports and blocks (docs/moderation.md). */
export const MODERATION_API_ERRORS = {
  CANNOT_BLOCK_SELF: {
    status: HttpStatus.FORBIDDEN,
    message: "Caller cannot block themselves",
  },
  CANNOT_REPORT_SELF: {
    status: HttpStatus.FORBIDDEN,
    message: "Caller cannot report themselves or their own photo",
  },
  CANNOT_RESOLVE_OWN_REPORT: {
    status: HttpStatus.FORBIDDEN,
    message: ({ reportId }: { reportId: string }) =>
      `Report "${reportId}", or one it settles too, was filed by the caller or is about them`,
  },
  CANNOT_DECIDE_OWN_CASE: {
    status: HttpStatus.FORBIDDEN,
    message:
      "The caller organizes the event, or filed a report in this case or is reported in it, so another moderator has to decide it",
  },
  OWN_REPORT_WAITS: {
    status: HttpStatus.FORBIDDEN,
    message: "A report about the caller waits for another moderator, who has to do this too until it is decided",
  },
  CANNOT_HANDLE_OWN_REPORT: {
    status: HttpStatus.FORBIDDEN,
    message: ({ reportId }: { reportId: string }) =>
      `Report "${reportId}" is about the caller, so another moderator has to handle it`,
  },
  CHANGED_SINCE_SHOWN: {
    status: HttpStatus.CONFLICT,
    message: "What this was based on has changed since the page showed it, so nothing was done",
  },
  REPORT_ALREADY_RESOLVED: {
    status: HttpStatus.CONFLICT,
    message: ({ reportId }: { reportId: string }) => `Report "${reportId}" was resolved by someone else first`,
  },
  REPORT_ESCALATED: {
    status: HttpStatus.FORBIDDEN,
    message: ({ reportId }: { reportId: string }) => `Report "${reportId}" is with the platform`,
  },
  EVIDENCE_NOT_AVAILABLE: {
    status: HttpStatus.NOT_FOUND,
    message: ({ reportId }: { reportId: string }) => `Report "${reportId}" has no reported object to show`,
  },
  EVIDENCE_REPORT_CLOSED: {
    status: HttpStatus.FORBIDDEN,
    message: ({ reportId }: { reportId: string }) =>
      `Report "${reportId}" is closed and not held, so its evidence is shut`,
  },
  PLATFORM_MODERATOR_ONLY: {
    status: HttpStatus.FORBIDDEN,
    message: "Only platform moderators may do this",
  },
  REPORT_CHANGED_CONCURRENTLY: {
    status: HttpStatus.CONFLICT,
    message: "The target, or the caller's open report on it, changed while the report was being filed",
  },
  REPORT_DAILY_LIMIT_REACHED: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    message: ({ limit }: { limit: number }) =>
      `Daily report limit reached (${limit} per event in ${REPORT_DAILY_LIMIT_WINDOW_HOURS} hours)`,
  },
  REPORT_RECENTLY_DISMISSED: {
    status: HttpStatus.CONFLICT,
    message: ({ days }: { days: number }) =>
      `The caller's report on this target was dismissed in the last ${days} days; it can be reported again after that`,
  },
  CANNOT_SUSPEND_MODERATOR: {
    status: HttpStatus.FORBIDDEN,
    message: "Platform moderators and admins, the caller included, cannot be suspended",
  },
  CANNOT_DELETE_MODERATOR: {
    status: HttpStatus.FORBIDDEN,
    message: "The accounts of platform moderators and admins, the caller included, cannot be deleted here",
  },
  REPORTED_EVENT_STILL_ACTIVE: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: ({ reportId }: { reportId: string }) =>
      `The event in report "${reportId}" is still running: suspend or delete it first, then uphold the report`,
  },
  REPORTED_MEMBER_STILL_ACTIVE: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: ({ reportId }: { reportId: string }) =>
      `The member in report "${reportId}" hasn't been dealt with: suspend their account first, then uphold the ` +
      `report, or remove them from the event, which upholds it`,
  },
  REPORTED_MEMBER_GONE: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: ({ reportId }: { reportId: string }) => `The member reported in report "${reportId}" no longer exists`,
  },
  REPORTED_PHOTO_GONE: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: ({ reportId }: { reportId: string }) => `The photo reported in report "${reportId}" no longer exists`,
  },
} as const satisfies Record<string, ApiErrorDefinition>;
