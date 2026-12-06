/**
 * Free-event terms shown on the account screen until paid plans ship
 * (`docs/event-quotas.md`). Account active-event caps still come from
 * `GET /users/me/limits`; these fill the per-event rows the account
 * endpoint does not return.
 */
export const FREE_EVENT_PLAN = {
  members: 30,
  storageLimitBytes: 3 * 1024 ** 3,
} as const;
