-- AlterEnum
ALTER TYPE "ActivityKind" ADD VALUE 'SUB_ISSUE_ADDED';
ALTER TYPE "ActivityKind" ADD VALUE 'SUB_ISSUE_REMOVED';
ALTER TYPE "ActivityKind" ADD VALUE 'SUB_ISSUE_CLOSED';
ALTER TYPE "ActivityKind" ADD VALUE 'SUB_ISSUE_REOPENED';

-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "parentId" UUID;

-- CreateTable
CREATE TABLE "IssueBlock" (
    "issueId" UUID NOT NULL,
    "blockedById" UUID NOT NULL,

    CONSTRAINT "IssueBlock_pkey" PRIMARY KEY ("issueId","blockedById")
);

-- CreateIndex
CREATE INDEX "Issue_parentId_idx" ON "Issue"("parentId");

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueBlock" ADD CONSTRAINT "IssueBlock_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueBlock" ADD CONSTRAINT "IssueBlock_blockedById_fkey" FOREIGN KEY ("blockedById") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The shortest loops. Longer ones are refused by features/work/relations.ts.
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_parentId_check" CHECK ("parentId" <> "id");
ALTER TABLE "IssueBlock" ADD CONSTRAINT "IssueBlock_blockedById_check" CHECK ("blockedById" <> "issueId");
