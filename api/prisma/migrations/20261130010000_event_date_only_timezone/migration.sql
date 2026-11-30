-- Calendar-day event dates and an IANA timezone for gallery day bounds.
-- Existing schedules keep their stored open/close instants; timezone is UTC
-- only as a backfill so the column can be required.

ALTER TABLE "Event" ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC';

ALTER TABLE "Event" ALTER COLUMN "timezone" DROP DEFAULT;

ALTER TABLE "Event" ALTER COLUMN "date" TYPE DATE USING (("date" AT TIME ZONE 'UTC')::date);
