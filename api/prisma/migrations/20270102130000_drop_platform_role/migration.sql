-- What was left from when staff were app users with a role (docs/moderation.md
-- §8). The API from before this no longer reads the role, nor saves a platform
-- verdict under an app user, so it runs on unchanged. An older one doesn't.

BEGIN;

-- Given a role in the app after the last copy, and decided something with it.
-- They can't come in, but what they decided has to name them.
INSERT INTO "Staff" ("id", "providerSub", "name", "role", "disabledAt", "updatedAt")
SELECT u."id", u."providerSub", COALESCE(d."name", 'Staff member'), 'MODERATOR', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "User" u
LEFT JOIN "UserDetails" d ON d."userId" = u."id"
WHERE EXISTS (SELECT 1 FROM "Report" r WHERE r."resolvedById" = u."id" AND r."closedByRole" = 'PLATFORM')
ON CONFLICT DO NOTHING;

-- The platform's verdicts from before there was "Staff".
UPDATE "Report" r
SET "resolvedByStaffId" = s."id", "resolvedById" = NULL
FROM "User" u
JOIN "Staff" s ON s."providerSub" = u."providerSub"
WHERE u."id" = r."resolvedById"
  AND r."closedByRole" = 'PLATFORM';

-- Now the role says which of the two columns may be set, in both directions.
-- Either may be empty: nobody closed it, or that account is deleted.
ALTER TABLE "Report" DROP CONSTRAINT "Report_staff_resolver_check";
ALTER TABLE "Report" ADD CONSTRAINT "Report_resolver_matches_role_check" CHECK (
  CASE
    WHEN "closedByRole" IS NOT DISTINCT FROM 'PLATFORM' THEN "resolvedById" IS NULL
    ELSE "resolvedByStaffId" IS NULL
  END
);

-- AlterTable
ALTER TABLE "User" DROP COLUMN "platformRole";

COMMIT;
