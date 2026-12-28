-- When the pending cleanup found a PENDING photo's upload in S3, so it asks
-- only once (docs/photos-architecture.md §10).
--
-- Adding a nullable column only changes the catalog: "Photo" is locked for an
-- instant and not rewritten. Null means "not asked yet", which is right for
-- every existing row. No index: the lookup reads the few PENDING photos of the
-- last day through the one on ("status", "createdAt").

-- AlterTable
ALTER TABLE "Photo" ADD COLUMN "foundInS3At" TIMESTAMP(3);
