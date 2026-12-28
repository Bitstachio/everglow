-- How often a plan limit refused someone, per reporting day and event
-- (docs/event-quotas.md, "Counting refusals"). Only new, empty objects: nothing
-- existing is locked. An API from before this change ignores the table.

-- CreateEnum
CREATE TYPE "PlanLimit" AS ENUM ('ACTIVE_EVENTS', 'EVENT_MEMBERS', 'EVENT_STORAGE');

-- CreateTable
CREATE TABLE "LimitRefusalDay" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "day" DATE NOT NULL,
    "limit" "PlanLimit" NOT NULL,
    "eventId" UUID,
    "count" INTEGER NOT NULL,

    CONSTRAINT "LimitRefusalDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LimitRefusalDay_day_limit_eventId_key" ON "LimitRefusalDay"("day", "limit", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "LimitRefusalDay_day_limit_key" ON "LimitRefusalDay"("day", "limit") WHERE ("eventId" IS NULL);

-- An account's limit names no event, and an event's limit always names one.
ALTER TABLE "LimitRefusalDay" ADD CONSTRAINT "LimitRefusalDay_eventId_check" CHECK (("limit" = 'ACTIVE_EVENTS') = ("eventId" IS NULL));
