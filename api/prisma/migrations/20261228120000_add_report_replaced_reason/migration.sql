-- A report closes as REPLACED when the same person reports the same thing
-- again for a graver reason (docs/moderation.md §2). Additive; nothing here
-- uses the value yet, since Postgres can't in the transaction that adds it.
ALTER TYPE "ReportClosedReason" ADD VALUE 'REPLACED';
