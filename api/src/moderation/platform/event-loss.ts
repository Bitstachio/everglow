import { Event, Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { removablePhotos } from "src/photos/removable-photos";
import { galleryClosesAtOnceRestored } from "src/plans/gallery-schedule";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { withoutModeratorReports } from "../moderator-reports";
import { settledWithTheEvent } from "../report-closure";
import { EventLossDto } from "./dto/event-loss.dto";

/** A decision on an event that isn't made yet. */
export type EventDecision = "RESTORE" | "END_REVIEW";

export const NOTHING: EventLossDto = { photos: 0, event: false };

type Gallery = Pick<
  Event,
  "suspendedAt" | "galleryOpensAt" | "galleryClosesAt" | "galleryClosedAt" | "deactivatedAt" | "timezone"
>;

/** Whether the gallery is closed once the event is restored: it may get back days and open again. */
const isClosedOnceRestored = (event: Gallery, now: Date): boolean => {
  const galleryClosesAt = galleryClosesAtOnceRestored(event, now);
  const isLater = galleryClosesAt !== null && event.galleryClosesAt !== null && galleryClosesAt > event.galleryClosesAt;
  const restored = isLater ? { ...event, galleryClosesAt, galleryClosedAt: null } : event;
  return galleryStateOf(restored, now) === GALLERY_STATES.CLOSED;
};

/** The reports that a restore dismisses: those about a moderator stay OPEN (docs/moderation.md §3). */
export const dismissedByRestore = (db: Prisma.TransactionClient, eventId: string): Promise<Prisma.ReportWhereInput> =>
  withoutModeratorReports(db, settledWithTheEvent(eventId));

/** Those reports, and whether another one about the event stays OPEN, which keeps its review (docs/moderation.md §4). */
export const settledByRestore = async (
  db: Prisma.TransactionClient,
  eventId: string,
): Promise<{ reportIds: string[]; keepsReview: boolean }> => {
  const dismissed = await db.report.findMany({ where: await dismissedByRestore(db, eventId), select: { id: true } });
  const reportIds = dismissed.map(({ id }) => id);
  const left = await db.report.count({
    where: { eventId, targetType: ReportTargetType.EVENT, status: ReportStatus.OPEN, id: { notIn: reportIds } },
  });
  return { reportIds, keepsReview: left > 0 };
};

/**
 * What would be deleted for good soon after the decision, because nothing else
 * keeps it any more: the hourly close job empties a closed gallery, and the
 * daily evidence job deletes an event nobody is in (docs/moderation.md §7).
 * What goes anyway isn't the decision's doing, and isn't counted.
 *
 * GET /admin/events/:eventId shows it, and the decision works it out again
 * under its locks. The job deletes by the same rule (removablePhotos), and a
 * database test holds this to what the jobs really do.
 */
export const eventLossAfter = async (
  db: Prisma.TransactionClient,
  eventId: string,
  decision: EventDecision,
  now: Date = new Date(),
): Promise<EventLossDto> => {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: {
      suspendedAt: true,
      underReviewAt: true,
      galleryOpensAt: true,
      galleryClosesAt: true,
      galleryClosedAt: true,
      deactivatedAt: true,
      timezone: true,
      _count: { select: { eventAccesses: true } },
    },
  });
  if (!event) return NOTHING;

  const restores = decision === "RESTORE";
  const isEmpty = event._count.eventAccesses === 0;
  const isClosed = galleryStateOf(event, now) === GALLERY_STATES.CLOSED;
  const staysClosed = restores ? isClosedOnceRestored(event, now) : isClosed;
  if (!staysClosed && !isEmpty) return NOTHING;

  const openReports = await db.report.count({ where: { eventId, status: ReportStatus.OPEN } });
  // Nothing keeps it now either.
  if (isEmpty && !event.underReviewAt && openReports === 0) return NOTHING;
  const { reportIds, keepsReview } = restores
    ? await settledByRestore(db, eventId)
    : { reportIds: [], keepsReview: false };
  const eventGoes = isEmpty && openReports === reportIds.length;
  if (!staysClosed && !eventGoes) return NOTHING;

  const photos = await db.photo.count({
    where: {
      eventId,
      AND: [
        eventGoes ? {} : removablePhotos({ reportIds, review: !keepsReview, suspension: restores }),
        isClosed ? { NOT: removablePhotos() } : {},
      ],
    },
  });
  return { photos, event: eventGoes };
};
