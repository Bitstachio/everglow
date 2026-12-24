-- A verdict of its own in the audit log: a child-safety report upheld once
-- the account or event it is about has been dealt with (docs/moderation.md §3).
ALTER TYPE "AdminAuditAction" ADD VALUE 'REPORT_UPHELD' AFTER 'REPORT_MEMBER_REMOVED';
