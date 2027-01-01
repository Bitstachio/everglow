import { Prisma, ReportQueue, ReportStatus } from "generated/prisma/client";
import { PLATFORM_ONLY_REPORT_REASONS, SEVERE_REPORT_REASONS, reportHideThreshold } from "./moderation.constants";
import { organizerReviewable } from "./reports.abilities";

/**
 * The event's reports that wait for this organizer's decision: OPEN, with the
 * organizers, theirs to read in the list, and not filed by them (organizers
 * cannot resolve reports they filed themselves; docs/moderation.md §3).
 */
export const waitingForOrganizer = (organizerId: string, eventId: string): Prisma.ReportWhereInput => ({
  AND: [
    { eventId, status: ReportStatus.OPEN, queue: ReportQueue.ORGANIZERS },
    organizerReviewable(organizerId) as Prisma.ReportWhereInput,
    { OR: [{ reporterId: null }, { reporterId: { not: organizerId } }] },
  ],
});

export interface OrganizerQueueSummary {
  /** Reports waiting for the organizer. */
  waiting: number;
  /** Of those, the ones filed at or after `since`. */
  arrived: number;
  /** Reported photos the organizer can see and other members can't, until it is decided. */
  hiddenPhotos: number;
}

/**
 * Who filed the severe reports among the event's reports this organizer may
 * read, leaving out their own. Null is someone whose account is gone. Only for
 * deciding when a push goes out: it never says who filed what.
 */
export const severeReporters = async (
  db: Prisma.TransactionClient,
  organizerId: string,
  eventId: string,
  filed: Prisma.ReportWhereInput,
): Promise<(string | null)[]> => {
  const reports = await db.report.findMany({
    where: {
      AND: [
        { eventId, reason: { in: [...SEVERE_REPORT_REASONS] } },
        organizerReviewable(organizerId) as Prisma.ReportWhereInput,
        { OR: [{ reporterId: null }, { reporterId: { not: organizerId } }] },
        filed,
      ],
    },
    distinct: ["reporterId"],
    select: { reporterId: true },
  });
  return reports.map(({ reporterId }) => reporterId);
};

/** What a push to this organizer about the event's reports can say: counts only, never who or what. */
export const summarizeOrganizerQueue = async (
  db: Prisma.TransactionClient,
  organizerId: string,
  eventId: string,
  since: Date,
): Promise<OrganizerQueueSummary> => {
  const waitingWhere = waitingForOrganizer(organizerId, eventId);
  const waiting = await db.report.count({ where: waitingWhere });
  if (waiting === 0) return { waiting, arrived: 0, hiddenPhotos: 0 };
  const arrived = await db.report.count({ where: { AND: [waitingWhere, { createdAt: { gte: since } }] } });

  // Hidden the way PhotoVisibilityService hides it: a severe report, or enough reports of any kind.
  const memberCount = await db.eventAccess.count({ where: { eventId } });
  const overThreshold = await db.report.groupBy({
    by: ["photoId"],
    where: { eventId, status: ReportStatus.OPEN, photoId: { not: null } },
    having: { photoId: { _count: { gte: reportHideThreshold(memberCount) } } },
  });
  const hiddenPhotos = await db.photo.count({
    where: {
      eventId,
      AND: [
        { reports: { some: waitingWhere } },
        { reports: { none: { status: ReportStatus.OPEN, reason: { in: [...PLATFORM_ONLY_REPORT_REASONS] } } } },
      ],
      OR: [
        { id: { in: overThreshold.flatMap(({ photoId }) => (photoId ? [photoId] : [])) } },
        { reports: { some: { status: ReportStatus.OPEN, reason: { in: [...SEVERE_REPORT_REASONS] } } } },
      ],
    },
  });
  return { waiting, arrived, hiddenPhotos };
};
