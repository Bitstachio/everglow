-- Staff get a table of their own, apart from the people who use the app
-- (docs/moderation.md §8). Nothing reads or writes it yet, nor the columns that
-- point to it, so the API from before this runs on unchanged: access to /admin
-- still comes from User.platformRole.

BEGIN;

-- CreateTable
CREATE TABLE "Staff" (
    "id" UUID NOT NULL,
    "providerSub" VARCHAR(255) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Staff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Staff_providerSub_key" ON "Staff"("providerSub");

-- Everyone with a role now. They keep their user id, because the audit log names
-- them by it and its entries can't be changed. An account that was suspended
-- can't reach /admin, and one being deleted is leaving.
INSERT INTO "Staff" ("id", "providerSub", "name", "role", "disabledAt", "updatedAt")
SELECT u."id", u."providerSub", COALESCE(d."name", 'Staff member'), u."platformRole", u."suspendedAt", CURRENT_TIMESTAMP
FROM "User" u
LEFT JOIN "UserDetails" d ON d."userId" = u."id"
WHERE u."platformRole" IS NOT NULL
  AND u."deletionStartedAt" IS NULL;

-- AlterTable
ALTER TABLE "Report" ADD COLUMN "resolvedByStaffId" UUID;

-- AlterTable
ALTER TABLE "EventBan" ADD COLUMN "bannedByStaffId" UUID;

-- AlterTable
ALTER TABLE "CarriedBan" ADD COLUMN "bannedByStaffId" UUID;

-- CreateIndex
CREATE INDEX "Report_resolvedByStaffId_idx" ON "Report"("resolvedByStaffId");

-- CreateIndex
CREATE INDEX "EventBan_bannedByStaffId_idx" ON "EventBan"("bannedByStaffId");

-- CreateIndex
CREATE INDEX "CarriedBan_bannedByStaffId_idx" ON "CarriedBan"("bannedByStaffId");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_resolvedByStaffId_fkey" FOREIGN KEY ("resolvedByStaffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventBan" ADD CONSTRAINT "EventBan_bannedByStaffId_fkey" FOREIGN KEY ("bannedByStaffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarriedBan" ADD CONSTRAINT "CarriedBan_bannedByStaffId_fkey" FOREIGN KEY ("bannedByStaffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK constraints Prisma's schema language cannot express: an app user or a
-- staff member did it, never both. Both may be empty, for a report nobody
-- closed, or once the app user's account is deleted.
--
-- The platform's verdicts still put a user id in resolvedById, so this can't
-- refuse that yet.
ALTER TABLE "Report" ADD CONSTRAINT "Report_staff_resolver_check" CHECK (
  "resolvedByStaffId" IS NULL
  OR ("resolvedById" IS NULL AND "closedByRole" IS NOT DISTINCT FROM 'PLATFORM')
);

ALTER TABLE "EventBan" ADD CONSTRAINT "EventBan_one_banner_check" CHECK (
  num_nonnulls("bannedById", "bannedByStaffId") <= 1
);

COMMIT;
