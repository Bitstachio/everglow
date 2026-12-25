-- An account a moderator deletes for the person it belongs to
-- (docs/moderation.md §8).
ALTER TYPE "AdminAuditAction" ADD VALUE 'ACCOUNT_DELETED';
