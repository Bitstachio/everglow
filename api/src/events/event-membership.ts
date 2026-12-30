import {
  AccessLevel,
  Prisma,
  ReportActorRole,
  ReportClosedReason,
  ReportEscalation,
  ReportQueue,
  ReportStatus,
} from "generated/prisma/client";
import { SEVERE_REPORT_REASONS } from "src/moderation/moderation.constants";
import { keepModeratorReports } from "src/moderation/moderator-reports";
import { assertNotHeldByPlatform, lockEventState } from "src/moderation/pending-moderation";
import { EscalatedReport, escalateToPlatform } from "src/moderation/report-escalation";
import { deleteUploadsInTransaction } from "src/photos/photo-deletion";
import { GALLERY_STATES, galleryStateOf } from "src/plans/plans.constants";
import { lockForTransaction } from "src/prisma/advisory-lock";
import { type EventInviteAccessLevel } from "./events.invitation";

/**
 * What happens to a departing member's photos in the event: chosen by the
 * organizer who removes them, or by the member who leaves.
 */
export const MEMBER_PHOTOS = {
  /** They stay in the event, still credited to the member and counted against their storage; they can delete them later. */
  KEEP: "KEEP",
  /** Everything the member uploaded to the event is deleted. */
  DELETE: "DELETE",
} as const;
export type MemberPhotos = (typeof MEMBER_PHOTOS)[keyof typeof MEMBER_PHOTOS];

/**
 * What an organizer's choice for a removed member's photos comes to, with the
 * event's row locked until the transaction ends (docs/moderation.md §6). Refuses
 * to delete them while the platform reviews or suspended the event. In a closed
 * one the photos still there are kept for the platform, so they stay, as when a
 * member leaves. Take it after lockEventReports.
 */
export const lockedMemberPhotos = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  photos: MemberPhotos,
): Promise<MemberPhotos> => {
  if (photos === MEMBER_PHOTOS.KEEP) return photos;
  const event = await lockEventState(tx, eventId);
  // Gone: the writes that follow say so.
  if (!event) return photos;
  assertNotHeldByPlatform(event);
  return galleryStateOf(event) === GALLERY_STATES.CLOSED ? MEMBER_PHOTOS.KEEP : photos;
};

/**
 * Remembers that an organizer made this member a viewer, so that joining the
 * event again keeps them one, or forgets it when they get another role. Run it
 * in the transaction that changes the role, after the change
 * (docs/moderation.md §6).
 */
export const recordRoleChange = async (
  tx: Prisma.TransactionClient,
  { eventId, userId, accessLevel }: { eventId: string; userId: string; accessLevel: AccessLevel },
): Promise<void> => {
  if (accessLevel !== AccessLevel.VIEWER) {
    await tx.eventViewerRestriction.deleteMany({ where: { eventId, userId } });
    return;
  }
  await tx.eventViewerRestriction.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: { eventId, userId },
    update: {},
  });
};

/** The role joining with an invite gives this person: the invite's, or viewer if an organizer made them one. */
export const accessLevelOnJoin = async (
  client: Prisma.TransactionClient,
  { eventId, userId, invited }: { eventId: string; userId: string; invited: EventInviteAccessLevel },
): Promise<EventInviteAccessLevel> => {
  const restriction = await client.eventViewerRestriction.findUnique({
    where: { eventId_userId: { eventId, userId } },
    select: { eventId: true },
  });
  return restriction ? AccessLevel.VIEWER : invited;
};

/**
 * Makes one person's joins to an event and their removals from it take turns,
 * until the transaction ends. A ban not saved yet can't be read, and neither
 * can a membership, so without this each could miss the other. It is about one
 * person: nobody else's join waits. Take it after the event's row, which a
 * removal must not write from then on: the join waiting here has it locked.
 */
export const lockMembership = (tx: Prisma.TransactionClient, eventId: string, userId: string): Promise<void> =>
  lockForTransaction(tx, `event-membership:${eventId}:${userId}`);

/**
 * Takes the event's and the member's rows in the order a delete of the event
 * or of the account does, before a change to the membership that also writes a
 * row pointing at both.
 */
export const lockEventAndMember = async (
  tx: Prisma.TransactionClient,
  eventId: string,
  userId: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR KEY SHARE`;
  await tx.$executeRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR KEY SHARE`;
};

export interface RemoveMemberInput {
  eventId: string;
  userId: string;
  /** The organizer removing them: recorded on the ban, and as the resolver of any reports it closes. */
  removedById: string;
  /** Whether an organizer or the platform removes them: how the reports on their deleted photos close. */
  removedByRole: typeof ReportActorRole.ORGANIZER | typeof ReportActorRole.PLATFORM;
  photos: MemberPhotos;
  /** Photos the caller deletes itself, e.g. the one a report is about. */
  excludePhotoIds?: string[];
}

export interface RemovedMember {
  /** They were out of the event and banned from it before this, so it changes nothing for them. */
  alreadyRemoved: boolean;
  /** Objects to purge once the transaction has committed. */
  photoKeys: string[];
  photosDeleted: number;
  reportsClosed: number;
  /** Reports on their deleted photos that moved to the platform; the caller logs them. */
  reportsEscalated: EscalatedReport[];
  /** Reports they filed in the event that closed as REPORTER_REMOVED. */
  filedReportsClosed: number;
  /** Reports they filed in the event that moved to the platform instead: the severe ones (SEVERE_DISMISSED), and those about a moderator. The caller logs them. */
  filedReportsEscalated: EscalatedReport[];
}

/**
 * What happens to the OPEN reports a removed member filed in the event, while
 * they are still with the organizers (docs/moderation.md §6): removing the
 * reporter is a judgment that their reports there no longer count, so they
 * close as DISMISSED, REPORTER_REMOVED and stop counting toward the photo
 * hide threshold. A severe one is treated as a dismissal of it would be: it
 * moves to the platform instead (SEVERE_DISMISSED), and what it hides stays
 * hidden until the platform has looked. One about a moderator, severe or not,
 * moves there too, for a verdict of its own (keepModeratorReports). Reports
 * already with the platform are left alone.
 */
const settleReportsFiledBy = async (
  tx: Prisma.TransactionClient,
  { eventId, userId, removedById, removedByRole }: RemoveMemberInput,
): Promise<{ closed: number; escalated: EscalatedReport[] }> => {
  const filed = { eventId, reporterId: userId, status: ReportStatus.OPEN, queue: ReportQueue.ORGANIZERS };
  const { settled, moved } = await keepModeratorReports(tx, filed);

  const severe = await tx.report.findMany({
    where: { ...settled, reason: { in: [...SEVERE_REPORT_REASONS] } },
    select: { id: true },
  });
  const escalated = await escalateToPlatform(
    tx,
    severe.map((report) => report.id),
    ReportEscalation.SEVERE_DISMISSED,
  );

  const { count } = await tx.report.updateMany({
    where: { ...settled, reason: { notIn: [...SEVERE_REPORT_REASONS] } },
    data: {
      status: ReportStatus.DISMISSED,
      closedReason: ReportClosedReason.REPORTER_REMOVED,
      closedByRole: removedByRole,
      resolvedById: removedById,
      resolvedAt: new Date(),
    },
  });

  return { closed: count, escalated: [...moved, ...escalated] };
};

/**
 * Removing a member, by any route: the participant endpoint, or REMOVE_MEMBER
 * on a report by an organizer or the platform. Run it inside the caller's transaction. It
 * deletes the membership, bans them from rejoining through the invitation
 * link (a repeat ban keeps the first), settles the OPEN reports they filed
 * in the event (settleReportsFiledBy), and with DELETE removes every photo
 * they uploaded to the event, closing those photos' OPEN reports first
 * because their photoId is SET NULL with the row. Objects are the caller's to
 * purge after the commit, never inside a database transaction.
 *
 * A plain helper rather than a service method: ReportsService needs it, and
 * ModerationModule cannot import EventsModule without a cycle.
 */
export const removeMemberInTransaction = async (
  tx: Prisma.TransactionClient,
  input: RemoveMemberInput,
): Promise<RemovedMember> => {
  const { eventId, userId, removedById, removedByRole, photos, excludePhotoIds = [] } = input;
  await lockEventAndMember(tx, eventId, userId);
  await lockMembership(tx, eventId, userId);
  const left = await tx.eventAccess.deleteMany({ where: { eventId, userId } });
  const ban = await tx.eventBan.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { id: true } });
  await tx.eventBan.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: { eventId, userId, bannedById: removedById },
    update: {},
  });
  const filed = await settleReportsFiledBy(tx, input);
  const removed = {
    alreadyRemoved: left.count === 0 && !!ban,
    filedReportsClosed: filed.closed,
    filedReportsEscalated: filed.escalated,
  };

  if (photos === MEMBER_PHOTOS.KEEP) {
    return { photoKeys: [], photosDeleted: 0, reportsClosed: 0, reportsEscalated: [], ...removed };
  }

  const deleted = await deleteUploadsInTransaction(tx, {
    eventId,
    userId,
    closedBy: { id: removedById, role: removedByRole },
    excludePhotoIds,
  });
  return {
    photoKeys: deleted.photoKeys,
    photosDeleted: deleted.photosDeleted,
    reportsClosed: deleted.reportsClosed,
    reportsEscalated: deleted.reportsEscalated,
    ...removed,
  };
};
