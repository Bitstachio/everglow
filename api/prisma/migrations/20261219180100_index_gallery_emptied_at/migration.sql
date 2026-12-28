-- The close job's sweep: closed galleries not known to be empty. CONCURRENTLY
-- builds it without blocking writes to "Event", and can't run in a transaction.
-- In a migration of its own, so a build that fails leaves nothing else half
-- done: drop the invalid index, `prisma migrate resolve --rolled-back
-- 20261219180100_index_gallery_emptied_at`, and deploy again.

-- CreateIndex
CREATE INDEX CONCURRENTLY "Event_galleryEmptiedAt_galleryClosedAt_idx" ON "Event"("galleryEmptiedAt", "galleryClosedAt");
