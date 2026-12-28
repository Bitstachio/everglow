-- Which reports are about someone's photo or cover: asked for the moderator who
-- reads the audit log, since what was done to those is kept from them
-- (docs/moderation.md §8). CONCURRENTLY builds it without blocking writes to
-- "ReportEvidence", and can't run in a transaction. In a migration of its own,
-- so a build that fails leaves nothing else half done: drop the invalid index,
-- `prisma migrate resolve --rolled-back
-- 20261221220100_index_report_evidence_subject`, and deploy again.

-- CreateIndex
CREATE INDEX CONCURRENTLY "ReportEvidence_subjectUserId_idx" ON "ReportEvidence"("subjectUserId");
