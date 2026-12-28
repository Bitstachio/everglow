-- Why a report about a moderator is still open after a decision that closes
-- the others: it needs a verdict of its own (docs/moderation.md §3).
ALTER TYPE "ReportEscalation" ADD VALUE 'TARGET_IS_MODERATOR';
