import { PlanLimit } from "generated/prisma/client";
import type { ApiErrorArgs, ApiErrorCode } from "src/common/errors/api-error-codes";
import { ApiException } from "src/common/errors/api.exception";

const LIMIT_BY_CODE = {
  ACTIVE_EVENT_LIMIT_REACHED: PlanLimit.ACTIVE_EVENTS,
  EVENT_MEMBER_LIMIT_REACHED: PlanLimit.EVENT_MEMBERS,
  EVENT_STORAGE_LIMIT_REACHED: PlanLimit.EVENT_STORAGE,
} as const satisfies Partial<Record<ApiErrorCode, PlanLimit>>;

type PlanLimitCode = keyof typeof LIMIT_BY_CODE;

/** What a refusal was measured against. */
export interface RefusedTerms {
  /** The event's plan version; null for an account's limit, which comes from none. */
  planId: string | null;
  /** The limit itself, with anything given to that one event added. */
  limitValue: bigint;
}

/**
 * A plan limit refusing a request. Throw this, not a plain ApiException, so the
 * refusal is counted (limit-refusals.ts) under the terms the check really used:
 * reading them again later could find a plan or a bonus that changed since.
 *
 * `refused` is for that count alone. The answer is made from the code and its
 * message, as for any ApiException.
 */
export class PlanLimitException<C extends PlanLimitCode = PlanLimitCode> extends ApiException<C> {
  readonly limit: PlanLimit;

  constructor(
    code: C,
    readonly refused: RefusedTerms,
    ...params: ApiErrorArgs<C>
  ) {
    super(code, ...params);
    this.limit = LIMIT_BY_CODE[code];
  }
}
