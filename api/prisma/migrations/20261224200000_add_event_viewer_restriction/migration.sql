-- Someone an organizer made a viewer stays one when they leave and join again
-- (docs/moderation.md §6). Additive only: the API version before this one
-- neither reads nor writes the table, and its deletes cascade here.

-- CreateTable
CREATE TABLE "EventViewerRestriction" (
    "eventId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventViewerRestriction_pkey" PRIMARY KEY ("eventId","userId")
);

-- CreateIndex
CREATE INDEX "EventViewerRestriction_userId_idx" ON "EventViewerRestriction"("userId");

-- AddForeignKey
ALTER TABLE "EventViewerRestriction" ADD CONSTRAINT "EventViewerRestriction_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventViewerRestriction" ADD CONSTRAINT "EventViewerRestriction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
