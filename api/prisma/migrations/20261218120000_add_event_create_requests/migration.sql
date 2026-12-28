-- The key a create request carried and the event it made, so the same request
-- sent again answers with that event (docs/event-quotas.md). Additive: a new
-- table, which the running API neither reads nor writes. The foreign keys
-- check no rows, so "User" and "Event" are locked only for an instant.

-- CreateTable
CREATE TABLE "EventCreateRequest" (
    "creatorId" UUID NOT NULL,
    "requestKey" UUID NOT NULL,
    "detailsHash" CHAR(64) NOT NULL,
    "eventId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventCreateRequest_pkey" PRIMARY KEY ("creatorId","requestKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "EventCreateRequest_eventId_key" ON "EventCreateRequest"("eventId");

-- AddForeignKey
ALTER TABLE "EventCreateRequest" ADD CONSTRAINT "EventCreateRequest_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventCreateRequest" ADD CONSTRAINT "EventCreateRequest_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

