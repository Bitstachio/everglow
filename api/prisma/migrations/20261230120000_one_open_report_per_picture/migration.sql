-- One OPEN report per reporter, target and picture (docs/moderation.md §1). A
-- report about a member or an event says which picture it is about, so one about
-- a later picture can be open beside it.
--
-- In one transaction, which Prisma doesn't open by itself: the new indexes are
-- there before the old ones go, no filing sees the table without either, and a
-- migration that fails leaves nothing behind and can run again.
--
-- The API that still runs meanwhile inserts with ON CONFLICT DO NOTHING, which
-- names no index, and leaves the column at its default, so its own repeats still
-- collide.

BEGIN;

-- AlterTable
ALTER TABLE "Report" ADD COLUMN "pictureKey" VARCHAR(255) NOT NULL DEFAULT '';

-- The OPEN reports get the picture their evidence names, so that a repeat still
-- finds them. Closed ones are outside the indexes.
UPDATE "Report" r SET "pictureKey" = e."objectS3Key"
FROM "ReportEvidence" e
WHERE e."reportId" = r."id"
  AND r."status" = 'OPEN'
  AND r."targetType" IN ('MEMBER', 'EVENT')
  AND e."objectS3Key" IS NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Report_reporterId_eventId_reportedUserId_pictureKey_key" ON "Report"("reporterId", "eventId", "reportedUserId", "pictureKey") WHERE ("status" = 'OPEN' AND "targetType" = 'MEMBER');

-- CreateIndex
CREATE UNIQUE INDEX "Report_reporterId_eventId_pictureKey_key" ON "Report"("reporterId", "eventId", "pictureKey") WHERE ("status" = 'OPEN' AND "targetType" = 'EVENT');

-- DropIndex
DROP INDEX "Report_reporterId_eventId_reportedUserId_key";

-- DropIndex
DROP INDEX "Report_reporterId_eventId_key";

COMMIT;
