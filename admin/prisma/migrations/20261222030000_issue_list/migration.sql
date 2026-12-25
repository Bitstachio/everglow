-- CreateIndex
CREATE INDEX "Issue_status_updatedAt_id_idx" ON "Issue"("status", "updatedAt" DESC, "id" DESC);
