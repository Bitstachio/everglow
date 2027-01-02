import { Event, NotificationType, Prisma } from "generated/prisma/client";
import { reportingDay } from "src/common/utils/reporting-day";
import { GALLERY_CLOSING_WINDOWS, NOTIFICATION_CATALOGUE } from "src/notifications/notification-catalogue";
import { galleryClosesAtOnceRestored } from "src/plans/gallery-schedule";
import { lockDailyTotals } from "src/totals/daily-totals-lock";

/**
 * Gives a suspended event's gallery back the days it lost
 * (galleryClosesAtOnceRestored). One whose closing date passed meanwhile is
 * open again, with the photos the close job kept. Returns the new closing
 * date, or null when the date stays as it is.
 *
 * Call it in the transaction that restores the event, before the suspension is
 * lifted and after lockEventReports, which the close job takes too: it either
 * closed the gallery first, which is undone here, or finds the new date.
 */
export const giveBackSuspendedDays = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  now: Date = new Date(),
): Promise<Date | null> => {
  // An organizer may be closing the gallery right now, which has to be seen here.
  await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
  const event = await tx.event.findUnique({
    where: { id: eventId },
    select: { suspendedAt: true, galleryOpensAt: true, galleryClosesAt: true, deactivatedAt: true, timezone: true },
  });
  if (!event?.galleryClosesAt) return null;

  const galleryClosesAt = galleryClosesAtOnceRestored(event, now);
  if (!galleryClosesAt || galleryClosesAt <= event.galleryClosesAt) return null;

  await tx.event.update({
    where: { id: eventId },
    data: { galleryClosesAt, galleryClosedAt: null, galleryEmptiedAt: null },
  });
  if (event.galleryClosesAt <= now) await uncountClose(tx, eventId, event.galleryClosesAt);
  await allowClosingReminders(tx, eventId, event.galleryClosesAt);
  return galleryClosesAt;
};

/**
 * Takes back that the gallery closed at `closedAt`, so that it is counted once,
 * when it really closes. Its summary goes, and with it the days of its photos:
 * until then the photos themselves are counted, those still to come included.
 */
const uncountClose = async (tx: Prisma.TransactionClient, eventId: string, closedAt: Date): Promise<void> => {
  await lockDailyTotals(tx);
  await tx.gallerySummary.deleteMany({ where: { eventId } });
  // No row when that night's totals are still to come: they won't find it closed.
  await tx.dailyTotals.updateMany({
    where: { day: new Date(`${reportingDay(closedAt)}T00:00:00.000Z`), galleriesClosed: { gt: 0 } },
    data: { galleriesClosed: { decrement: 1 } },
  });
};

/**
 * Lets the closing reminders go out for the new date to people who had them for
 * the old one. The old ones stay on record, under a key that says which date
 * they were about.
 */
const allowClosingReminders = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  oldDate: NonNullable<Event["galleryClosesAt"]>,
): Promise<void> => {
  const members = await tx.eventAccess.findMany({ where: { eventId }, select: { userId: true } });
  const { dedupeKey } = NOTIFICATION_CATALOGUE[NotificationType.GALLERY_CLOSING];
  const keys = members.flatMap(({ userId }) =>
    GALLERY_CLOSING_WINDOWS.map((window) => dedupeKey(userId, { eventId, window })),
  );
  await tx.$executeRaw`
    UPDATE "Notification" SET "dedupeKey" = "dedupeKey" || ${`:${oldDate.toISOString()}`}
    WHERE "dedupeKey" = ANY(${keys}::text[])`;
};
