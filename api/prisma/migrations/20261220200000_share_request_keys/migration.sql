-- One table for the keys that make a create safe to send again, for every kind
-- of create (docs/request-keys.md), instead of a table for each. The event keys
-- move over unchanged: the same detail hashes, under the scope EVENT_CREATE.
--
-- In one transaction. The new table is empty until the copy, and the old one is
-- small, so "EventCreateRequest" is locked only for the copy. An API from before
-- this change still writes the old table: deploy the code with the migration.

-- CreateTable
CREATE TABLE "RequestKey" (
    "userId" UUID NOT NULL,
    "scope" VARCHAR(32) NOT NULL,
    "key" UUID NOT NULL,
    "detailsHash" CHAR(64) NOT NULL,
    "resourceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestKey_pkey" PRIMARY KEY ("userId","scope","key")
);

-- AddForeignKey
ALTER TABLE "RequestKey" ADD CONSTRAINT "RequestKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Move the event keys
INSERT INTO "RequestKey" ("userId", "scope", "key", "detailsHash", "resourceId", "createdAt")
SELECT "creatorId", 'EVENT_CREATE', "requestKey", "detailsHash", "eventId", "createdAt" FROM "EventCreateRequest";

-- DropTable
DROP TABLE "EventCreateRequest";
