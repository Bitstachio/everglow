import { PlanLimit } from "generated/prisma/client";
import type { PinoLogger } from "nestjs-pino";
import { trackBackgroundWork } from "src/common/shutdown/background-work";
import { reportingDay } from "src/common/utils/reporting-day";
import type { PrismaService } from "src/prisma/prisma.service";
import { PlanLimitException, type RefusedTerms } from "./plan-limit.exception";

/**
 * Counts `error` when it is a plan limit refusing a request, for the admin
 * dashboard (docs/event-quotas.md, "Counting refusals"). Any other error is
 * ignored, so a caller can pass whatever its transaction threw.
 *
 * Call it once the transaction that refused has ended and won't be tried
 * again. Inside it, the count would be rolled back with the refusal, or need a
 * second connection while the first is still held; before a retry, one request
 * could count twice.
 *
 * Returns at once and never throws: the person's answer doesn't wait for the
 * count or depend on it. A stopping API lets the write finish.
 */
export const countRefusal = (prisma: PrismaService, logger: PinoLogger, error: unknown, eventId?: string): void => {
  if (!(error instanceof PlanLimitException)) return;
  const { limit, refused } = error as PlanLimitException;

  void trackBackgroundWork(addRefusal(prisma, limit, refused, eventId)).catch((failure: unknown) =>
    // Not tried again: a write that got no answer may have been saved all the same.
    logger.error(
      { err: failure as Error, event: "plan.limit_refusal.count_failed", limit, eventId },
      "A refused limit was not counted",
    ),
  );
};

/**
 * One more refusal today, under the plan version and limit value the check
 * refused with. A single statement, so refusals at the same moment all count.
 */
const addRefusal = async (
  prisma: PrismaService,
  limit: PlanLimit,
  { planId, limitValue }: RefusedTerms,
  eventId?: string,
): Promise<void> => {
  const day = reportingDay();
  // An account's limit is about no event and no plan version, and nulls never
  // collide in the unique index with those columns: these rows have their own.
  if (limit === PlanLimit.ACTIVE_EVENTS) {
    await prisma.$executeRaw`
      INSERT INTO "LimitRefusalDay" AS counted ("day", "limit", "limitValue", "count")
      VALUES (${day}::date, ${limit}::"PlanLimit", ${limitValue}, 1)
      ON CONFLICT ("day", "limit", "limitValue") WHERE "eventId" IS NULL DO UPDATE SET "count" = counted."count" + 1`;
    return;
  }
  await prisma.$executeRaw`
    INSERT INTO "LimitRefusalDay" AS counted ("day", "limit", "eventId", "planId", "limitValue", "count")
    VALUES (${day}::date, ${limit}::"PlanLimit", ${eventId}::uuid, ${planId}::uuid, ${limitValue}, 1)
    ON CONFLICT ("day", "limit", "eventId", "planId", "limitValue") DO UPDATE SET "count" = counted."count" + 1`;
};
