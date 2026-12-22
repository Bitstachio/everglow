-- Which plan version, and which limit value, each refusal happened under
-- (docs/event-quotas.md, "Counting refusals"). An event can later move to
-- another plan or be deleted, and then nothing else says it.
--
-- An API from before this change still answers people correctly but can't count:
-- its ON CONFLICT needs the indexes dropped below. Each count lost until the new
-- version runs is logged as plan.limit_refusal.count_failed. Keeping the old
-- indexes would refuse a second row on a day a limit changes.
--
-- The table is small and nothing waits for its writes, so one transaction may
-- hold its lock throughout.
ALTER TABLE "LimitRefusalDay" ADD COLUMN "planId" UUID,
ADD COLUMN "limitValue" BIGINT;

-- Only what is known for certain is filled in. An account could always have two
-- active events for as long as this table has existed.
UPDATE "LimitRefusalDay" SET "limitValue" = 2 WHERE "limit" = 'ACTIVE_EVENTS';

-- No event has ever changed plan, and plan rows never change, so an event that
-- still exists has the plan and member limit it had then. Its storage limit also
-- counts bonus storage, which could have been given after the refusal: with a
-- bonus, the value stays null. A deleted event's rows keep both null.
UPDATE "LimitRefusalDay" AS r
SET "planId" = p."id",
    "limitValue" = CASE
      WHEN r."limit" = 'EVENT_MEMBERS' THEN p."memberLimit"
      WHEN e."bonusStorageBytes" = 0 THEN p."storageLimitBytes"
    END
FROM "Event" AS e
JOIN "Plan" AS p ON p."id" = e."planId"
WHERE e."id" = r."eventId";

-- DropIndex
DROP INDEX "LimitRefusalDay_day_limit_eventId_key";

-- DropIndex
DROP INDEX "LimitRefusalDay_day_limit_key";

-- CreateIndex
CREATE UNIQUE INDEX "LimitRefusalDay_day_limit_eventId_planId_limitValue_key" ON "LimitRefusalDay"("day", "limit", "eventId", "planId", "limitValue");

-- CreateIndex
CREATE UNIQUE INDEX "LimitRefusalDay_day_limit_limitValue_key" ON "LimitRefusalDay"("day", "limit", "limitValue") WHERE ("eventId" IS NULL);

-- An account's limit comes from no plan version. Not in schema.prisma: Prisma
-- doesn't model checks.
ALTER TABLE "LimitRefusalDay" ADD CONSTRAINT "LimitRefusalDay_planId_check" CHECK ("limit" <> 'ACTIVE_EVENTS' OR "planId" IS NULL);

-- AddForeignKey: last, so the lock on "Plan" is held for an instant.
ALTER TABLE "LimitRefusalDay" ADD CONSTRAINT "LimitRefusalDay_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
