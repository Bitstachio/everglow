-- CreateTable
CREATE TABLE "AgentChange" (
    "id" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "issueId" UUID NOT NULL,
    "commentId" UUID,
    "kind" "ActivityKind" NOT NULL,
    "fingerprint" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentChange_connectionId_createdAt_idx" ON "AgentChange"("connectionId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentChange_createdAt_id_idx" ON "AgentChange"("createdAt" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AgentConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentChange" ADD CONSTRAINT "AgentChange_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

