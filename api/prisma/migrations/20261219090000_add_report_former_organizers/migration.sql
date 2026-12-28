-- Who organized the event of a report about it, and no longer does
-- (docs/moderation.md §8). The table starts empty, so nothing is rewritten or
-- scanned, and code from before it runs on unchanged.
--
-- This and the next three migrations each lock one table in use, for an
-- instant. Prisma runs a file in one transaction: in a single file they would
-- hold one such table while waiting for the next, and deadlock with requests.
CREATE TABLE "ReportFormerOrganizer" (
    "reportId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "ReportFormerOrganizer_pkey" PRIMARY KEY ("reportId","userId")
);

-- CreateIndex
CREATE INDEX "ReportFormerOrganizer_userId_idx" ON "ReportFormerOrganizer"("userId");

-- AddForeignKey
ALTER TABLE "ReportFormerOrganizer" ADD CONSTRAINT "ReportFormerOrganizer_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
