-- The permanent record of what moderators and admins do under /admin
-- (docs/moderation.md §8). A new, empty table with no foreign keys: no table in
-- use is locked, and code from before it runs on unchanged.

-- CreateEnum
CREATE TYPE "AdminAuditAction" AS ENUM ('REPORT_VIEWED', 'REPORT_EVIDENCE_VIEWED', 'REPORT_DISMISSED', 'REPORT_PHOTO_REMOVED', 'REPORT_MEMBER_REMOVED', 'REPORT_HOLD_SET', 'REPORT_HOLD_RELEASED', 'REPORT_AUTHORITY_REPORTED', 'EVENT_EDITED', 'EVENT_COVER_REMOVED', 'EVENT_SUSPENDED', 'EVENT_RESTORED', 'EVENT_REVIEW_LIFTED', 'EVENT_DELETED', 'ACCOUNT_SUSPENDED', 'ACCOUNT_UNSUSPENDED');

-- CreateTable
CREATE TABLE "AdminAuditEntry" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" UUID NOT NULL,
    "action" "AdminAuditAction" NOT NULL,
    "reportId" UUID,
    "eventId" UUID,
    "targetUserId" UUID,
    "ownCase" BOOLEAN NOT NULL DEFAULT false,
    "details" JSONB,

    CONSTRAINT "AdminAuditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminAuditEntry_createdAt_id_idx" ON "AdminAuditEntry"("createdAt", "id");

-- CreateIndex
CREATE INDEX "AdminAuditEntry_actorId_createdAt_id_idx" ON "AdminAuditEntry"("actorId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "AdminAuditEntry_action_createdAt_id_idx" ON "AdminAuditEntry"("action", "createdAt", "id");

-- Entries are only ever added. The API has no code that changes one; this also
-- stops a bug, a script or a query typed by hand. A purge the privacy rules may
-- ask for one day has to lift the trigger in a migration of its own, where it
-- is reviewed. Whoever owns the database can still drop it.
CREATE FUNCTION "refuse_admin_audit_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AdminAuditEntry is append-only: % refused', TG_OP;
END;
$$ LANGUAGE plpgsql;

-- Per statement, not per row: a TRUNCATE has no rows to fire on.
CREATE TRIGGER "admin_audit_is_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "AdminAuditEntry"
FOR EACH STATEMENT
EXECUTE FUNCTION "refuse_admin_audit_change"();
