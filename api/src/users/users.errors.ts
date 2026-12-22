import { HttpStatus } from "@nestjs/common";
import type { ApiErrorDefinition } from "src/common/errors/api-error.types";
import { USERNAME_CHANGE_LIMIT, USERNAME_CHANGE_WINDOW_DAYS } from "./users.constants";

export const USER_API_ERRORS = {
  // 401 for the same reason as below. The one answer that proves a deletion
  // finished: only a token Auth0 signed for that identity gets it.
  ACCOUNT_DELETED: {
    status: HttpStatus.UNAUTHORIZED,
    message: "This account was deleted",
  },
  // 401, the status the auth guard uses, so a client that knows nothing of it
  // still signs out; the code lets the app say why (docs/account-deletion.md §4).
  ACCOUNT_DELETION_IN_PROGRESS: {
    status: HttpStatus.UNAUTHORIZED,
    message: "This account is being deleted",
  },
  // Nothing was changed: the saga could not have finished, so it never started.
  ACCOUNT_DELETION_UNAVAILABLE: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: "Account deletion is not available right now",
  },
  ACCOUNT_SUSPENDED: {
    status: HttpStatus.FORBIDDEN,
    message: "Account is suspended",
  },
  AVATAR_CHANGED_CONCURRENTLY: {
    status: HttpStatus.CONFLICT,
    message: "Avatar was changed by another request",
  },
  DETAILS_ALREADY_EXIST: {
    status: HttpStatus.CONFLICT,
    message: "User has already completed onboarding",
  },
  ONBOARDING_INCOMPLETE: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: "Onboarding is incomplete",
  },
  PASSWORD_CHANGE_NOT_AVAILABLE: {
    status: HttpStatus.FORBIDDEN,
    message: "Password changes are only available for database identities",
  },
  TERMS_NOT_ACCEPTED: {
    status: HttpStatus.FORBIDDEN,
    message: "Terms of service must be accepted before continuing",
  },
  // 403, not 401: the token is good, signing in again would bring the same
  // kind, and a 401 signs the phone app out (docs/authentication.md §2.2).
  TOKEN_NOT_FOR_ROUTE: {
    status: HttpStatus.FORBIDDEN,
    message: ({ issuedTo, takes }: { issuedTo: string; takes: string }) =>
      `The token was issued to the ${issuedTo}, and this route takes only the ${takes}'s`,
  },
  USERNAME_CHANGE_LIMITED: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    message: ({ availableAt }: { availableAt: Date }) =>
      `Username change limit reached (${USERNAME_CHANGE_LIMIT} per ${USERNAME_CHANGE_WINDOW_DAYS} days); available after ${availableAt.toISOString()}`,
  },
  USERNAME_RESERVED: {
    status: HttpStatus.BAD_REQUEST,
    message: ({ username }: { username: string }) => `Username "${username}" is reserved`,
    logMessage: "The username is reserved",
  },
  USERNAME_TAKEN: {
    status: HttpStatus.CONFLICT,
    message: ({ username }: { username: string }) => `Username "${username}" is taken`,
    logMessage: "The username is taken",
  },
} as const satisfies Record<string, ApiErrorDefinition>;
