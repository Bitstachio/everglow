-- A profile picture a moderator looks at or removes from the account's page
-- (docs/moderation.md §8).
--
-- In one transaction, which Prisma doesn't open by itself: a migration that
-- fails leaves neither value behind and can run again. Nothing here uses them,
-- since Postgres takes a new value only once it is saved.

BEGIN;

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE 'ACCOUNT_PICTURE_VIEWED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'ACCOUNT_PICTURE_REMOVED';

COMMIT;
