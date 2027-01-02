import {
  AccessLevel,
  Prisma,
  Report,
  ReportEvidence,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { NOT_JUDGED_ON_ITS_OWN, PLATFORM_ONLY_REPORT_REASONS } from "./moderation.constants";
import { withoutModeratorReports } from "./moderator-reports";
import { findAccountIdsOf, findWorkingModeratorIds } from "./platform-team";
import { withReplacementOutcome } from "./replaced-reports";
import {
  dismissedWithPicture,
  keepsNoOtherPicture,
  onDeletedPhoto,
  onSameCover,
  removedWithPicture,
} from "./same-picture";

/** What tells whom a report is about. */
export type ReportSubject = Pick<Report, "id" | "targetType" | "eventId" | "reportedUserId"> & {
  evidence: Pick<ReportEvidence, "subjectUserId"> | null;
};

/** What a ReportSubject is read with. */
export const reportSubjectSelect = {
  id: true,
  targetType: true,
  eventId: true,
  reportedUserId: true,
  evidence: { select: { subjectUserId: true } },
} satisfies Prisma.ReportSelect;

const findOrganizers = (
  tx: Prisma.TransactionClient,
  eventIds: string[],
): Promise<{ eventId: string; userId: string }[]> =>
  tx.eventAccess.findMany({
    where: { eventId: { in: eventIds }, accessLevel: AccessLevel.ORGANIZER },
    select: { eventId: true, userId: true },
  });

/**
 * Who organized the event while there was a report about it, and has left, was
 * removed or demoted since, or lost the event itself. Read it after
 * findOrganizers: someone who leaves between the two is then in the first.
 */
const findFormerOrganizers = (
  tx: Prisma.TransactionClient,
  report: Prisma.ReportWhereInput,
): Promise<{ reportId: string; userId: string }[]> =>
  tx.reportFormerOrganizer.findMany({ where: { report }, select: { reportId: true, userId: true } });

/**
 * Everyone each report is about: whoever it names, whose photo or cover it
 * reports, and for a report about the event everyone who has organized it
 * since the report was filed. Leaving the event or deleting it changes
 * nothing. Both rules below read it from here.
 */
const findSubjects = async (
  tx: Prisma.TransactionClient,
  reports: ReportSubject[],
): Promise<Map<string, Set<string | null>>> => {
  const subjects = new Map(
    reports.map((report) => [report.id, new Set([report.reportedUserId, report.evidence?.subjectUserId ?? null])]),
  );
  const aboutEvents = reports.filter((report) => report.targetType === ReportTargetType.EVENT);
  if (aboutEvents.length === 0) return subjects;

  const eventIds = new Set(aboutEvents.map((report) => report.eventId).filter((eventId) => eventId !== null));
  const organizers = await findOrganizers(tx, [...eventIds]);
  const former = await findFormerOrganizers(tx, { id: { in: aboutEvents.map((report) => report.id) } });
  for (const report of aboutEvents) {
    for (const { eventId, userId } of organizers) if (eventId === report.eventId) subjects.get(report.id)?.add(userId);
  }
  for (const { reportId, userId } of former) subjects.get(reportId)?.add(userId);
  return subjects;
};

/** Whether the moderator filed one of the OPEN reports, or one is about them. */
const isOwnCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  reports: Prisma.ReportWhereInput,
): Promise<boolean> => {
  const open = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, reports] },
    select: { ...reportSubjectSelect, reporterId: true },
  });
  const accountIds = await findAccountIdsOf(tx, moderatorId);
  if (open.some(({ reporterId }) => reporterId !== null && accountIds.includes(reporterId))) return true;
  return (await findReportsAbout(tx, moderatorId, open)).size > 0;
};

/**
 * Refuses a moderator's decision on their own case (docs/moderation.md §8):
 * they filed one of its OPEN reports, or one is about them. Whoever is part of
 * a case steps back, without exception: when that is every moderator, it waits
 * until someone who is no part of it has the role. A decision on an event has
 * more to it (assertNotOwnEvent).
 *
 * Run it in the transaction that makes the decision, before its writes: they
 * close the reports this reads.
 */
export const assertNotOwnCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  reports: Prisma.ReportWhereInput,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<void> => {
  if (await isOwnCase(tx, moderatorId, reports)) throw refusal();
};

/** The reports about the event itself: what most decisions on it settle. */
const ABOUT_THE_EVENT = { targetType: ReportTargetType.EVENT } satisfies Prisma.ReportWhereInput;

/**
 * The events that are the moderator's own case: they organize it, filed one of
 * the OPEN reports a decision on it settles, or a report in it is about them,
 * OPEN or closed, unless it was DISMISSED (a replaced one has the outcome of
 * the report that took its place). It doesn't matter what that one is about:
 * were it only one about the event, the answer would tell someone who no longer
 * organizes it what kind theirs is.
 *
 * @param settled The reports the decision closes, unless that is every one about the event.
 * @param within Only this event.
 */
export const findOwnEventIds = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  settled: Prisma.ReportWhereInput = ABOUT_THE_EVENT,
  within: { eventId?: string } = {},
): Promise<string[]> => {
  const accountIds = await findAccountIdsOf(tx, moderatorId);
  const organized = await tx.eventAccess.findMany({
    where: { ...within, userId: { in: accountIds }, accessLevel: AccessLevel.ORGANIZER },
    select: { eventId: true },
  });
  // After the organizers, for the reason findFormerOrganizers gives.
  const aboutThem = await findReportIdsAbout(tx, moderatorId);
  const own = await tx.report.findMany({
    where: { ...within, id: { in: aboutThem }, status: { not: ReportStatus.DISMISSED } },
  });
  const about = (await withReplacementOutcome(tx, own)).filter(({ status }) => status !== ReportStatus.DISMISSED);
  const filed = await tx.report.findMany({
    where: { ...within, AND: [{ status: ReportStatus.OPEN, reporterId: { in: accountIds } }, settled] },
    select: { eventId: true },
  });
  return [
    ...new Set([...organized, ...about, ...filed].map(({ eventId }) => eventId).filter((eventId) => eventId !== null)),
  ];
};

/**
 * Whether a decision on the event is the moderator's own case (findOwnEventIds).
 *
 * What only the decision needs is kept from them then, and never otherwise:
 * whoever may take it has to see what it does.
 */
export const isOwnEvent = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  settled?: Prisma.ReportWhereInput,
): Promise<boolean> => (await findOwnEventIds(tx, moderatorId, settled, { eventId })).length > 0;

/** The accounts that are the moderator's own case: their own, and those they have an OPEN report about. */
export const findOwnAccountIds = async (tx: Prisma.TransactionClient, moderatorId: string): Promise<string[]> => {
  const accountIds = await findAccountIdsOf(tx, moderatorId);
  const filed = await tx.report.findMany({
    where: { status: ReportStatus.OPEN, reporterId: { in: accountIds }, reportedUserId: { not: null } },
    select: { reportedUserId: true },
  });
  return [...accountIds, ...filed.map(({ reportedUserId }) => reportedUserId!)];
};

/** assertNotOwnCase for a decision on the event, a verdict on a report about it included (isOwnEvent). */
export const assertNotOwnEvent = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  settled?: Prisma.ReportWhereInput,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<void> => {
  if (await isOwnEvent(tx, moderatorId, eventId, settled)) throw refusal();
};

/**
 * The ids of the reports that are about the moderator, OPEN or closed: about
 * them, their photo, a cover they set, or an event they organize or organized
 * then (findSubjects).
 */
export const findReportsAbout = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  reports: ReportSubject[],
): Promise<Set<string>> => {
  const accountIds = await findAccountIdsOf(tx, moderatorId);
  const subjects = await findSubjects(tx, reports);
  return new Set(
    reports.map(({ id }) => id).filter((id) => accountIds.some((accountId) => subjects.get(id)?.has(accountId))),
  );
};

/**
 * Every report about the moderator, OPEN or closed: findSubjects' rule asked
 * the other way round, for a list that has to leave them out before it knows
 * which reports it holds. A database test holds the two to the same answer.
 */
export const findReportIdsAbout = async (tx: Prisma.TransactionClient, moderatorId: string): Promise<string[]> => {
  const userId = { in: await findAccountIdsOf(tx, moderatorId) };
  const [named, theirPhotoOrCover, organized] = await Promise.all([
    tx.report.findMany({ where: { reportedUserId: userId }, select: { id: true } }),
    tx.reportEvidence.findMany({ where: { subjectUserId: userId }, select: { reportId: true } }),
    tx.report.findMany({
      where: {
        targetType: ReportTargetType.EVENT,
        event: { eventAccesses: { some: { userId, accessLevel: AccessLevel.ORGANIZER } } },
      },
      select: { id: true },
    }),
  ]);
  // After the organizers, for the reason findFormerOrganizers gives.
  const former = await tx.reportFormerOrganizer.findMany({
    where: { userId, report: { targetType: ReportTargetType.EVENT } },
    select: { reportId: true },
  });
  return [
    ...new Set([
      ...[...named, ...organized].map(({ id }) => id),
      ...[...theirPhotoOrCover, ...former].map(({ reportId }) => reportId),
    ]),
  ];
};

/**
 * Refuses what could tell a moderator who reported them, while a report about
 * them is OPEN (docs/moderation.md §8). Suspending the account that filed it,
 * or removing that member, is their own case, but a refusal for that account
 * alone would name it. So nobody is asked about: the answer is the same whomever
 * they mean, and says only what `aboutCaller` in GET /admin/reports tells them.
 * Ask it before anything is read that depends on the account.
 *
 * @param within The event, for an action that settles only what was filed there.
 */
export const assertNoOwnReportWaits = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  within: { eventId?: string | null } = {},
): Promise<void> => {
  const reportIds = await findReportIdsAbout(tx, moderatorId);
  if (reportIds.length === 0) return;
  const own = await tx.report.findMany({ where: { id: { in: reportIds }, ...within } });
  if ((await withReplacementOutcome(tx, own)).some(({ status }) => status === ReportStatus.OPEN)) {
    throw new ApiException("OWN_REPORT_WAITS");
  }
};

/**
 * Keeps a report about the moderator shut to them: who filed it, the note, its
 * evidence and its hold (docs/moderation.md §8). Ask it as soon as the report is
 * read: any other refusal before it says what kind of report it is.
 */
export const assertNotAboutModerator = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  report: ReportSubject,
  refusal = (): ApiException => new ApiException("CANNOT_HANDLE_OWN_REPORT", { reportId: report.id }),
): Promise<void> => {
  if ((await findReportsAbout(tx, moderatorId, [report])).size > 0) throw refusal();
};

/** The reports on the same photo or member, as far as that can still be told. Null when only the report itself is known. */
const onSameTarget = (
  report: Pick<Report, "eventId" | "targetType" | "photoId" | "reportedUserId" | "reason"> & {
    evidence: Pick<ReportEvidence, "objectS3Key"> | null;
  },
): Prisma.ReportWhereInput | null => {
  const { eventId, targetType, photoId, reportedUserId } = report;
  // The others about the event may be about something else in it.
  if (targetType === ReportTargetType.EVENT) return null;
  if (targetType === ReportTargetType.PHOTO) return photoId ? { photoId } : onDeletedPhoto(report);
  // Without the account or the event, nothing says that two reports belong together.
  if (!reportedUserId || !eventId) return null;
  return { AND: [{ eventId, targetType, reportedUserId }, keepsNoOtherPicture(report)] };
};

/**
 * Whether no working moderator can decide the report freely, because each of
 * them is part of its case, until someone else has the role. The alerts about a
 * report say so. Null when it couldn't be read: the alert goes out all the same.
 */
export const isNobodyFree = async (db: Prisma.TransactionClient, reportId: string): Promise<boolean | null> => {
  try {
    const report = await db.report.findUniqueOrThrow({
      where: { id: reportId },
      include: { evidence: { select: { objectS3Key: true } } },
    });
    const { eventId, targetType, reason } = report;
    // A verdict closes the reports on the same photo or member together. Not
    // another one about a moderator, or a child-safety one when it is for
    // something else, or an intimate-image one about a person: those wait for
    // their own. One on a person's picture counts in every event.
    const sameTarget = onSameTarget(report);
    const onTarget = sameTarget && {
      AND: [
        sameTarget,
        reason === ReportReason.CHILD_SAFETY ? { NOT: NOT_JUDGED_ON_ITS_OWN.NOT } : NOT_JUDGED_ON_ITS_OWN,
      ],
    };
    // For a child-safety or intimate-image report, free is who can give both answers (docs/moderation.md §8).
    const needsBoth = PLATFORM_ONLY_REPORT_REASONS.includes(reason);
    const cover = targetType === ReportTargetType.EVENT ? report.evidence?.objectS3Key : null;
    const isIntimateCover = reason === ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE && cover;
    const together = [
      onTarget,
      dismissedWithPicture(report),
      needsBoth ? removedWithPicture(report) : null,
      isIntimateCover ? onSameCover(eventId, cover) : null,
    ].filter((where) => where !== null);
    const settled = {
      OR: [
        { id: reportId },
        // An empty OR would match every report here.
        ...(together.length > 0 ? [await withoutModeratorReports(db, { OR: together })] : []),
      ],
    };
    for (const id of await findWorkingModeratorIds(db)) {
      const isTheirs =
        targetType === ReportTargetType.EVENT && eventId
          ? await isOwnEvent(db, id, eventId, settled)
          : await isOwnCase(db, id, settled);
      if (!isTheirs) return false;
    }
    return true;
  } catch {
    return null;
  }
};
