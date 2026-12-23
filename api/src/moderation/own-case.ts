import { AccessLevel, Prisma, Report, ReportEvidence, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { PLATFORM_TEAM } from "./platform-team";

/**
 * A platform moderator, or admin, who can act. A suspended account can't reach /admin,
 * and one that is being deleted is leaving.
 */
export const WORKING_MODERATOR = {
  ...PLATFORM_TEAM,
  suspendedAt: null,
  deletionStartedAt: null,
} satisfies Prisma.UserWhereInput;

/** What a platform moderator is about to decide. */
export interface PlatformCase {
  /** The reports it is about; only the OPEN ones count. */
  reports: Prisma.ReportWhereInput;
  /** For a decision assertNoOwnReportWaits refuses as well: the reports that keep a moderator from it. */
  keptBy?: Prisma.ReportWhereInput;
}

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

/** Everyone any of the reports is about. */
const findEveryoneAbout = async (
  tx: Prisma.TransactionClient,
  reports: ReportSubject[],
): Promise<Set<string | null>> => {
  const subjects = await findSubjects(tx, reports);
  return new Set([...subjects.values()].flatMap((users) => [...users]));
};

const findWorkingModerators = (tx: Prisma.TransactionClient): Promise<{ id: string }[]> =>
  tx.user.findMany({ where: WORKING_MODERATOR, select: { id: true } });

/**
 * How much a moderator is part of a case. It goes to whoever is the least part
 * of it, so there is always someone who may decide: a rule that asks only
 * whether a moderator is part of it could refuse every one of them for good.
 */
const PART = { NONE: 0, FILED: 1, ABOUT: 2, ORGANIZES: 3 } as const;
type PartOf = (userId: string) => (typeof PART)[keyof typeof PART];

/**
 * Whether a WORKING_MODERATOR is less part of the case, and can take it.
 *
 * @param keptBy Where an OPEN report about a moderator keeps them from this
 *   decision too: they can't take it, so nobody leaves it to them.
 */
const isLessPartOfIt = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  partOf: PartOf,
  keptBy?: Prisma.ReportWhereInput,
): Promise<boolean> => {
  const others = (await findWorkingModerators(tx)).filter(({ id }) => partOf(id) < partOf(moderatorId));
  if (!keptBy) return others.length > 0;
  for (const { id } of others) if (!(await hasReportWaiting(tx, id, keptBy))) return true;
  return false;
};

/**
 * Refuses a moderator's decision on their own case while another moderator
 * could take it (docs/moderation.md §8): one who filed one of its OPEN
 * reports, or is the subject of one. Only a WORKING_MODERATOR who is less part
 * of it counts (PART): one who only filed a report in it goes before one it is
 * about. When nobody is left, the case would stay open for good, so the
 * decision goes through, and the caller logs it as `ownCase`. A decision on an
 * event has more to it (assertNotOwnEvent).
 *
 * Run it in the transaction that makes the decision, before its writes: they
 * close the reports this reads.
 *
 * @returns Whether the moderator is deciding their own case.
 */
export const assertNotOwnCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  { reports, keptBy }: PlatformCase,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<boolean> => {
  const open = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, reports] },
    select: { ...reportSubjectSelect, reporterId: true },
  });
  const about = await findEveryoneAbout(tx, open);
  const filed = new Set(open.map((report) => report.reporterId));
  const partOf: PartOf = (id) => (about.has(id) ? PART.ABOUT : filed.has(id) ? PART.FILED : PART.NONE);

  if (partOf(moderatorId) === PART.NONE) return false;
  if (await isLessPartOfIt(tx, moderatorId, partOf, keptBy)) throw refusal();
  return true;
};

/**
 * Whether a decision on the event is the moderator's own case, and whether it
 * is another one's to take. It is theirs when they organize the event, filed
 * one of the OPEN reports it settles, or any report in the event is about
 * them, OPEN or closed, whatever it is about. Were it only one about the
 * event, the answer would tell someone who no longer organizes it what kind
 * theirs is.
 *
 * While one about them waits for another moderator, they decide nothing on the
 * event, even when that other one organizes it: what the decision would delete
 * says what is reported there. Two who both have one waiting decide each
 * other's first.
 */
const findEventCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  settled: Prisma.ReportWhereInput = { eventId, targetType: ReportTargetType.EVENT },
): Promise<{ isTheirs: boolean; isLeftToAnother: boolean }> => {
  const organizers = new Set((await findOrganizers(tx, [eventId])).map(({ userId }) => userId));
  // After the organizers, for the reason findFormerOrganizers gives.
  const about = await findEveryoneAbout(
    tx,
    await tx.report.findMany({ where: { eventId }, select: reportSubjectSelect }),
  );
  const filed = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, settled] },
    select: { reporterId: true },
  });
  const filers = new Set(filed.map(({ reporterId }) => reporterId));
  const partOf: PartOf = (id) => {
    if (organizers.has(id)) return PART.ORGANIZES;
    if (about.has(id)) return PART.ABOUT;
    return filers.has(id) ? PART.FILED : PART.NONE;
  };

  const isTheirs = partOf(moderatorId) > PART.NONE;
  const isLeftToAnother =
    isTheirs &&
    ((await hasReportWaiting(tx, moderatorId, { eventId })) ||
      (await isLessPartOfIt(tx, moderatorId, partOf, { eventId })));
  return { isTheirs, isLeftToAnother };
};

/**
 * assertNotOwnCase for a decision on the event, a verdict on a report about it
 * included (findEventCase).
 *
 * @param settled The reports it closes, unless that is every one about the event.
 */
export const assertNotOwnEvent = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  settled?: Prisma.ReportWhereInput,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<boolean> => {
  const { isTheirs, isLeftToAnother } = await findEventCase(tx, moderatorId, eventId, settled);
  if (isLeftToAnother) throw refusal();
  return isTheirs;
};

/**
 * Whether assertNotOwnEvent would refuse the decision. What only that decision
 * needs is kept from the moderator then, and never otherwise: whoever may take
 * it has to see what it does.
 */
export const isEventLeftToAnother = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  settled?: Prisma.ReportWhereInput,
): Promise<boolean> => (await findEventCase(tx, moderatorId, eventId, settled)).isLeftToAnother;

/**
 * Which of the reports are about the moderator, OPEN or closed: about them,
 * their photo, a cover they set, or an event they organize or organized then
 * (findSubjects). Each comes with whether it waits for another moderator: a
 * WORKING_MODERATOR it is not about.
 */
export const findReportsAbout = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  reports: ReportSubject[],
): Promise<Map<string, boolean>> => {
  const subjects = await findSubjects(tx, reports);
  const isAbout = (report: ReportSubject, userId: string): boolean => subjects.get(report.id)?.has(userId) ?? false;

  const aboutThem = reports.filter((report) => isAbout(report, moderatorId));
  if (aboutThem.length === 0) return new Map();

  const moderators = await findWorkingModerators(tx);
  return new Map(aboutThem.map((report) => [report.id, moderators.some(({ id }) => !isAbout(report, id))]));
};

/**
 * Every report about the moderator, OPEN or closed: findSubjects' rule asked
 * the other way round, for a list that has to leave them out before it knows
 * which reports it holds. A database test holds the two to the same answer.
 */
export const findReportIdsAbout = async (tx: Prisma.TransactionClient, moderatorId: string): Promise<string[]> => {
  const [named, theirPhotoOrCover, organized] = await Promise.all([
    tx.report.findMany({ where: { reportedUserId: moderatorId }, select: { id: true } }),
    tx.reportEvidence.findMany({ where: { subjectUserId: moderatorId }, select: { reportId: true } }),
    tx.report.findMany({
      where: {
        targetType: ReportTargetType.EVENT,
        event: { eventAccesses: { some: { userId: moderatorId, accessLevel: AccessLevel.ORGANIZER } } },
      },
      select: { id: true },
    }),
  ]);
  // After the organizers, for the reason findFormerOrganizers gives.
  const former = await tx.reportFormerOrganizer.findMany({
    where: { userId: moderatorId, report: { targetType: ReportTargetType.EVENT } },
    select: { reportId: true },
  });
  return [
    ...new Set([
      ...[...named, ...organized].map(({ id }) => id),
      ...[...theirPhotoOrCover, ...former].map(({ reportId }) => reportId),
    ]),
  ];
};

/** For each report about the moderator that matches, whether it waits for another one. */
const ownReportsWaiting = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  matching: Prisma.ReportWhereInput,
): Promise<boolean[]> => {
  const reportIds = await findReportIdsAbout(tx, moderatorId);
  if (reportIds.length === 0) return [];
  const reports = await tx.report.findMany({
    where: { AND: [{ id: { in: reportIds } }, matching] },
    select: reportSubjectSelect,
  });
  return [...(await findReportsAbout(tx, moderatorId, reports)).values()];
};

/** Whether an OPEN report about the moderator that matches waits for another one. */
const hasReportWaiting = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  matching: Prisma.ReportWhereInput,
): Promise<boolean> =>
  (await ownReportsWaiting(tx, moderatorId, { status: ReportStatus.OPEN, ...matching })).includes(true);

/**
 * Refuses what could tell a moderator who reported them, while a report about
 * them waits for another moderator (docs/moderation.md §8). Suspending the
 * account that filed it, or removing that member, is their own case, but a
 * refusal for that account alone would name it. So nobody is asked about: the
 * answer is the same whomever they mean, and says only what `aboutCaller` in
 * GET /admin/reports tells them. Ask it before anything is read that depends
 * on the account.
 *
 * @param within The event, for an action that settles only what was filed there.
 * @returns Whether a report about them is OPEN there, with nobody else to take
 *   it. The caller logs it as `ownCase`, which names nobody either.
 */
export const assertNoOwnReportWaits = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  within: { eventId?: string | null } = {},
): Promise<boolean> => {
  const waits = await ownReportsWaiting(tx, moderatorId, { status: ReportStatus.OPEN, ...within });
  if (waits.includes(true)) throw new ApiException("OWN_REPORT_WAITS");
  return waits.length > 0;
};

/**
 * Keeps a report about the moderator shut to them while it waits for another
 * one: who filed it, the note, its evidence and its hold (docs/moderation.md
 * §8). Ask it as soon as the report is read: any other refusal before it says
 * what kind of report it is. The exception is assertNotOwnCase's, logged as `ownCase` too.
 *
 * @returns Whether the report is about the moderator.
 */
export const assertNotAboutModerator = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  report: ReportSubject,
  refusal = (): ApiException => new ApiException("CANNOT_HANDLE_OWN_REPORT", { reportId: report.id }),
): Promise<boolean> => {
  const waits = (await findReportsAbout(tx, moderatorId, [report])).get(report.id);
  if (waits) throw refusal();
  return waits !== undefined;
};
