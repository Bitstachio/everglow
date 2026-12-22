-- On its own, see 20261221210000_add_gallery_summary. SET NULL, so a deleted
-- event leaves its numbers behind without pointing at anything.

-- AddForeignKey
ALTER TABLE "GallerySummary" ADD CONSTRAINT "GallerySummary_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
