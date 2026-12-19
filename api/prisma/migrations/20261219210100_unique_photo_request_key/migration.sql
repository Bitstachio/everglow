-- One photo per uploader and key: what makes two requests at once one photo.
-- Nulls don't collide, so photos without a key are not affected. CONCURRENTLY
-- builds it without blocking writes to "Photo", and can't run in a transaction.
-- In a migration of its own, so a build that fails leaves nothing else half
-- done: drop the invalid index, `prisma migrate resolve --rolled-back
-- 20261219210100_unique_photo_request_key`, and deploy again.

-- CreateIndex
CREATE UNIQUE INDEX CONCURRENTLY "Photo_addedById_requestKey_key" ON "Photo"("addedById", "requestKey");
