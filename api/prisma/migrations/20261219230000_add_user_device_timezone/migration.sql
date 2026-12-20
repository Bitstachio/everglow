-- The phone's time zone, so that morning pushes follow the person who gets
-- them (docs/notifications.md §2). Additive and nullable: no table rewrite, and
-- an instance that does not know the column yet keeps working.

-- AlterTable
ALTER TABLE "UserDevice" ADD COLUMN "timezone" VARCHAR(64);
