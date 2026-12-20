import {
  AccessLevel,
  PlatformRole,
  Prisma,
  Report,
  ReportEvidence,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";

/**
 * A platform moderator who can act. A suspended account can't reach /admin,
 * and one that is being deleted is leaving.
 */
export const WORKING_MODERATOR = {
  platformRole: PlatformRole.MODERATOR,
  suspendedAt: null,
  deletionStartedAt: null,
} satisfies Prisma.UserWhereInput;

/** What a platform moderator is about to decide. */
export interface PlatformCase {
  /** The reports it is about; only the OPEN ones count. */
  reports: Prisma.ReportWhereInput;
  /** The event, when the decision is about the event itself. */
  eventId?: string | null;
}

/** The moderators and members a case belongs to. */
interface CaseParties {
  /** Whoever it is about: they come after everyone else who could act. */
  about: Set<string | null>;
  filedBy: Set<string | null>;
}

/**
 * Who has a stake in the case: whoever filed one of its OPEN reports or is
 * reported in it, and the event's organizers when it is about the event.
 */
const findParties = async (tx: Prisma.TransactionClient, { reports, eventId }: PlatformCase): Promise<CaseParties> => {
  const open = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, reports] },
    select: { reporterId: true, reportedUserId: true, evidence: { select: { subjectUserId: true } } },
  });
  const organizers = eventId ? await findOrganizers(tx, [eventId]) : [];
  return {
    about: new Set([
      ...open.flatMap((report) => [report.reportedUserId, report.evidence?.subjectUserId ?? null]),
      ...organizers.map((organizer) => organizer.userId),
    ]),
    filedBy: new Set(open.map((report) => report.reporterId)),
  };
};

const findOrganizers = (
  tx: Prisma.TransactionClient,
  eventIds: string[],
): Promise<{ eventId: string; userId: string }[]> =>
  tx.eventAccess.findMany({
    where: { eventId: { in: eventIds }, accessLevel: AccessLevel.ORGANIZER },
    select: { eventId: true, userId: true },
  });

const findWorkingModerators = (tx: Prisma.TransactionClient): Promise<{ id: string }[]> =>
  tx.user.findMany({ where: WORKING_MODERATOR, select: { id: true } });

/**
 * Refuses a moderator's decision on their own case while another moderator
 * could take it (docs/moderation.md §8). Only a WORKING_MODERATOR who is no
 * party to it either counts, except that one who only filed a report in it
 * still goes before one it is about. When nobody is left, the case would stay
 * open for good, so the decision goes through, and the caller logs it as
 * `ownCase`.
 *
 * Run it in the transaction that makes the decision, before its writes: they
 * close the reports this reads.
 *
 * @returns Whether the moderator is deciding their own case.
 */
export const assertNotOwnCase = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  decided: PlatformCase,
  refusal = (): ApiException => new ApiException("CANNOT_DECIDE_OWN_CASE"),
): Promise<boolean> => {
  const { about, filedBy } = await findParties(tx, decided);
  const aboutThem = about.has(moderatorId);
  if (!aboutThem && !filedBy.has(moderatorId)) return false;

  const moderators = await findWorkingModerators(tx);
  if (moderators.some(({ id }) => !about.has(id) && (aboutThem || !filedBy.has(id)))) throw refusal();
  return true;
};

/**
 * assertNotOwnCase for a decision on the event itself: the case is its OPEN
 * reports about the event, unless the decision settles others as well.
 */
export const assertNotOwnEvent = (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  eventId: string,
  reports: Prisma.ReportWhereInput = { eventId, targetType: ReportTargetType.EVENT },
): Promise<boolean> => assertNotOwnCase(tx, moderatorId, { reports, eventId });

/** What tells whom a report is about. */
export type ReportSubject = Pick<Report, "id" | "targetType" | "eventId" | "reportedUserId"> & {
  evidence: Pick<ReportEvidence, "subjectUserId"> | null;
};

/**
 * Which of the reports are about the moderator, OPEN or closed: about them,
 * their photo, a cover they set, or an event they organize. Each comes with
 * whether it waits for another moderator: a WORKING_MODERATOR it is not about.
 */
export const findReportsAbout = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  reports: ReportSubject[],
): Promise<Map<string, boolean>> => {
  const eventOf = (report: ReportSubject) => (report.targetType === ReportTargetType.EVENT ? report.eventId : null);
  const eventIds = [...new Set(reports.map(eventOf))].filter((eventId) => eventId !== null);
  const organizers = eventIds.length > 0 ? await findOrganizers(tx, eventIds) : [];
  const isAbout = (report: ReportSubject, userId: string): boolean =>
    report.reportedUserId === userId ||
    report.evidence?.subjectUserId === userId ||
    organizers.some((organizer) => organizer.eventId === eventOf(report) && organizer.userId === userId);

  const aboutThem = reports.filter((report) => isAbout(report, moderatorId));
  if (aboutThem.length === 0) return new Map();

  const moderators = await findWorkingModerators(tx);
  return new Map(aboutThem.map((report) => [report.id, moderators.some(({ id }) => !isAbout(report, id))]));
};

/**
 * Keeps a report about the moderator shut to them while it waits for another
 * one: who filed it, the note, its evidence and its hold (docs/moderation.md
 * §8). The exception is assertNotOwnCase's, logged as `ownCase` too.
 *
 * @returns Whether the report is about the moderator.
 */
export const assertNotAboutModerator = async (
  tx: Prisma.TransactionClient,
  moderatorId: string,
  report: ReportSubject,
): Promise<boolean> => {
  const waits = (await findReportsAbout(tx, moderatorId, [report])).get(report.id);
  if (waits) throw new ApiException("CANNOT_HANDLE_OWN_REPORT", { reportId: report.id });
  return waits !== undefined;
};
