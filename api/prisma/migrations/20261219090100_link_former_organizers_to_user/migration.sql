-- On its own, see 20261219090000_add_report_former_organizers.

-- AddForeignKey
ALTER TABLE "ReportFormerOrganizer" ADD CONSTRAINT "ReportFormerOrganizer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
