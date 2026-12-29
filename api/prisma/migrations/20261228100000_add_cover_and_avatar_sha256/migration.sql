-- The SHA-256 of each cover and profile picture, recorded at confirm like
-- Photo.sha256, to find and refuse identical copies of a removed image
-- (docs/moderation.md §7). Additive: two nullable columns and their indexes;
-- existing images are hashed by the opt-in backfill job
-- (PHOTO_HASH_BACKFILL_ENABLED).

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "coverSha256" CHAR(64);

-- AlterTable
ALTER TABLE "UserDetails" ADD COLUMN "avatarSha256" CHAR(64);

-- CreateIndex
CREATE INDEX "Event_coverSha256_idx" ON "Event"("coverSha256");

-- CreateIndex
CREATE INDEX "UserDetails_avatarSha256_idx" ON "UserDetails"("avatarSha256");
