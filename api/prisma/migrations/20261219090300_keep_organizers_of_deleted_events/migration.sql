-- On its own, see 20261219090000_add_report_former_organizers.
--
-- Before the event goes: its delete cuts the reports loose from it and takes
-- the memberships along, in an order the triggers above can't rely on.
CREATE FUNCTION "keep_organizers_of_deleted_event"() RETURNS trigger AS $$
BEGIN
  INSERT INTO "ReportFormerOrganizer" ("reportId", "userId")
  SELECT r."id", u."id"
  FROM "Report" r
  JOIN "EventAccess" a ON a."eventId" = r."eventId" AND a."accessLevel" = 'ORGANIZER'
  JOIN "User" u ON u."id" = a."userId" AND u."deletionStartedAt" IS NULL
  WHERE r."eventId" = OLD."id" AND r."targetType" = 'EVENT'
  ORDER BY r."id"
  FOR KEY SHARE OF r, u
  ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "keep_organizers_of_deleted_event"
BEFORE DELETE ON "Event"
FOR EACH ROW EXECUTE FUNCTION "keep_organizers_of_deleted_event"();
