-- The key an app gives each file it asks an upload URL for, so the same request
-- sent again gets the photos it already reserved (docs/uploads.md).
--
-- Adding a nullable column only changes the catalog: "Photo" is locked for an
-- instant and not rewritten. Null means "no key", which is right for every
-- existing row and for apps that don't send one.

-- AlterTable
ALTER TABLE "Photo" ADD COLUMN "requestKey" UUID;
