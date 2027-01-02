-- From the API that comes with this on, /admin lets in whoever is in "Staff",
-- and "User"."platformRole" counts for nothing (docs/moderation.md §8). Until
-- it runs, access still comes from the role, so this brings "Staff" up to what
-- the roles say now. Someone added with `pnpm run staff:create`, who has no
-- role on an account, is left as they are.

BEGIN;

-- Copied from an account that has lost its role since.
UPDATE "Staff" s
SET "disabledAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
FROM "User" u
WHERE u."id" = s."id"
  AND u."platformRole" IS NULL
  AND s."disabledAt" IS NULL;

-- Copied from an account that has been deleted since.
UPDATE "Staff" s
SET "disabledAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
WHERE s."disabledAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = s."id")
  AND EXISTS (SELECT 1 FROM "DeletedProviderSub" d WHERE d."formerUserId" = s."id");

-- Whoever has a role now has the same one here, and comes in only if they do
-- now: a suspended account can't, and one being deleted is leaving.
UPDATE "Staff" s
SET "role" = u."platformRole",
    "disabledAt" = COALESCE(u."suspendedAt", u."deletionStartedAt"),
    "updatedAt" = CURRENT_TIMESTAMP
FROM "User" u
WHERE u."providerSub" = s."providerSub"
  AND u."platformRole" IS NOT NULL
  AND (s."role" <> u."platformRole" OR s."disabledAt" IS DISTINCT FROM COALESCE(u."suspendedAt", u."deletionStartedAt"));

-- Given a role since. They keep their user id, as those copied before did.
INSERT INTO "Staff" ("id", "providerSub", "name", "role", "disabledAt", "updatedAt")
SELECT u."id", u."providerSub", COALESCE(d."name", 'Staff member'), u."platformRole",
  COALESCE(u."suspendedAt", u."deletionStartedAt"), CURRENT_TIMESTAMP
FROM "User" u
LEFT JOIN "UserDetails" d ON d."userId" = u."id"
WHERE u."platformRole" IS NOT NULL
ON CONFLICT DO NOTHING;

-- Lost their role before there was a table for staff, and decided something
-- while they had it. They can't come in. Without them the audit log couldn't
-- say who did it, and the closed reports couldn't point to them.
INSERT INTO "Staff" ("id", "providerSub", "name", "role", "disabledAt", "updatedAt")
SELECT u."id", u."providerSub", COALESCE(d."name", 'Staff member'), 'MODERATOR', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "User" u
LEFT JOIN "UserDetails" d ON d."userId" = u."id"
WHERE u."platformRole" IS NULL
  AND (
    EXISTS (SELECT 1 FROM "Report" r WHERE r."resolvedById" = u."id" AND r."closedByRole" = 'PLATFORM')
    OR EXISTS (SELECT 1 FROM "AdminAuditEntry" a WHERE a."actorId" = u."id")
  )
ON CONFLICT DO NOTHING;

COMMIT;
