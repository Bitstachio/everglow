-- What a gallery held when it closed (docs/usage-numbers.md). The table starts
-- empty and code from before it runs on unchanged. Galleries that closed before
-- it have lost their photos, so nothing is backfilled for them.
--
-- The link to "Event" is a migration of its own: each foreign key locks the
-- table it points at for an instant, and in one file the lock on "Plan" would
-- be held while waiting for the one on "Event".
CREATE TABLE "GallerySummary" (
    "id" UUID NOT NULL,
    "eventId" UUID,
    "planId" UUID NOT NULL,
    "openedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3) NOT NULL,
    "deactivated" BOOLEAN NOT NULL,
    "memberLimit" INTEGER,
    "storageLimitBytes" BIGINT,
    "members" INTEGER NOT NULL,
    "organizers" INTEGER NOT NULL,
    "contributors" INTEGER NOT NULL,
    "photos" INTEGER NOT NULL,
    "bytes" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GallerySummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GallerySummary_eventId_key" ON "GallerySummary"("eventId");

-- AddForeignKey
ALTER TABLE "GallerySummary" ADD CONSTRAINT "GallerySummary_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
