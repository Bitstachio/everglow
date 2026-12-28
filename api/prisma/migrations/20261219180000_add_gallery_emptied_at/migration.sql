-- When a closed gallery was found to hold no photo any more, so the hourly
-- close job can stop looking at it (docs/photos-architecture.md §12).
--
-- Adding a nullable column only changes the catalog: "Event" is locked for an
-- instant and not rewritten. Nothing is backfilled here. Null means "not known
-- to be empty", which is right for every existing row, and the job's first run
-- marks the galleries that are.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "galleryEmptiedAt" TIMESTAMP(3);
