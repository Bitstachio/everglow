import { AccessLevel, PhotoStatus, Prisma } from "generated/prisma/client";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";

/**
 * Saves what the event's gallery holds, for the admin dashboard
 * (docs/usage-numbers.md), and how many of its photos were added on each day,
 * which the nightly totals count from. Closing a gallery or deleting its event
 * removes the photo rows, and nothing else remembers these numbers.
 *
 * Call it in the transaction that closes the gallery at `now` or deletes the
 * event, before any row goes: then neither can happen without the numbers.
 * Every path that ends a gallery calls it, and the first one writes the row.
 * A gallery that closed earlier without one, before the table existed, gets
 * none: its photos are gone, and a count of 0 would be wrong.
 *
 * One statement, over one event's rows, so the transaction stays short. The
 * limits are what EventPlanService.limitsOf answers: the plan's, with the
 * event's bonus storage added, and null for no limit.
 */
export const saveGallerySummary = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  now: Date = new Date(),
): Promise<void> => {
  // Cast from text: the columns hold UTC without a zone, whatever the session's zone is.
  const at = Prisma.sql`${now.toISOString()}::timestamp(3)`;
  const ready = Prisma.sql`${PhotoStatus.READY}::"PhotoStatus"`;
  await tx.$executeRaw`
    WITH summary AS (
      INSERT INTO "GallerySummary" (
        "id", "eventId", "planId", "openedAt", "closedAt", "deactivated", "memberLimit", "storageLimitBytes",
        "members", "organizers", "contributors", "photos", "bytes"
      )
      SELECT
        gen_random_uuid(), e."id", e."planId",
        -- Deactivated or deleted while still upcoming: it never opened.
        CASE WHEN e."galleryOpensAt" <= closed."at" THEN e."galleryOpensAt" END,
        closed."at", e."deactivatedAt" IS NOT NULL, p."memberLimit", p."storageLimitBytes" + e."bonusStorageBytes",
        access."members", access."organizers", held."contributors", held."photos", held."bytes"
      FROM "Event" e
      JOIN "Plan" p ON p."id" = e."planId"
      -- The job comes up to an hour after the close time. A deleted event's gallery may still be open.
      CROSS JOIN LATERAL (SELECT LEAST(e."galleryClosesAt", ${at}) AS "at") closed
      CROSS JOIN LATERAL (
        SELECT count(*) AS "members",
          count(*) FILTER (WHERE "accessLevel" = ${AccessLevel.ORGANIZER}::"AccessLevel") AS "organizers"
        FROM "EventAccess" WHERE "eventId" = e."id"
      ) access
      CROSS JOIN LATERAL (
        SELECT count(DISTINCT "addedById") AS "contributors", count(*) AS "photos", COALESCE(sum("sizeBytes"), 0) AS "bytes"
        FROM "Photo" WHERE "eventId" = e."id" AND "status" = ${ready}
      ) held
      WHERE e."id" = ${eventId}::uuid AND (e."galleryClosedAt" IS NULL OR e."galleryClosedAt" = ${at})
      ON CONFLICT ("eventId") DO NOTHING
      RETURNING "id", "eventId"
    )
    INSERT INTO "GalleryPhotoDay" ("galleryId", "day", "photos")
    SELECT s."id", (photo."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${REPORTING_TIME_ZONE}::text)::date, count(*)
    FROM summary s
    JOIN "Photo" photo ON photo."eventId" = s."eventId" AND photo."status" = ${ready}
    GROUP BY 1, 2`;
};
