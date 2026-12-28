-- On its own, see 20261219090000_add_report_former_organizers.
--
-- The database writes the rows itself, whichever code or cascade takes an
-- organizer away. An account that is being deleted is left out: its rows would
-- go with it. Reports are locked in id order, as the purge locks them, and one
-- that is purged meanwhile is skipped.
CREATE FUNCTION "keep_departed_organizer"() RETURNS trigger AS $$
BEGIN
  INSERT INTO "ReportFormerOrganizer" ("reportId", "userId")
  SELECT r."id", u."id"
  FROM "Report" r
  JOIN "User" u ON u."id" = OLD."userId" AND u."deletionStartedAt" IS NULL
  WHERE r."eventId" = OLD."eventId" AND r."targetType" = 'EVENT'
  ORDER BY r."id"
  FOR KEY SHARE OF r, u
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "keep_departed_organizer_on_delete"
AFTER DELETE ON "EventAccess"
FOR EACH ROW WHEN (OLD."accessLevel" = 'ORGANIZER')
EXECUTE FUNCTION "keep_departed_organizer"();

CREATE TRIGGER "keep_departed_organizer_on_demotion"
AFTER UPDATE OF "accessLevel" ON "EventAccess"
FOR EACH ROW WHEN (OLD."accessLevel" = 'ORGANIZER' AND NEW."accessLevel" <> 'ORGANIZER')
EXECUTE FUNCTION "keep_departed_organizer"();
