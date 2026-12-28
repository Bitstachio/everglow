import { AccessLevel, Prisma, ReportEscalation, ReportStatus, ReportTargetType } from "generated/prisma/client";
import { PLATFORM_TEAM } from "./platform-team";
import { EscalatedReport, escalateToPlatform } from "./report-escalation";

/** Someone who is deleting their account is leaving the team: their reports settle as anyone's do then. */
const findTeam = async (tx: Prisma.TransactionClient): Promise<string[]> => {
  const team = await tx.user.findMany({ where: { ...PLATFORM_TEAM, deletionStartedAt: null }, select: { id: true } });
  return team.map(({ id }) => id);
};

/**
 * The reports about any of these people: findSubjects' rule (own-case.ts) as a
 * filter. A database test holds the two to the same answer.
 */
const aboutAnyOf = (userIds: string[]): Prisma.ReportWhereInput => {
  const userId = { in: userIds };
  return {
    OR: [
      { reportedUserId: userId },
      { evidence: { is: { subjectUserId: userId } } },
      {
        targetType: ReportTargetType.EVENT,
        OR: [
          { event: { is: { eventAccesses: { some: { userId, accessLevel: AccessLevel.ORGANIZER } } } } },
          { formerOrganizers: { some: { userId } } },
        ],
      },
    ],
  };
};

/** Every other report. Spelled out: `NOT` would drop the reports whose reported account is gone, NULL being neither. */
const aboutNoneOf = (userIds: string[]): Prisma.ReportWhereInput => ({
  AND: [
    { OR: [{ reportedUserId: null }, { reportedUserId: { notIn: userIds } }] },
    {
      OR: [
        { evidence: { is: null } },
        { evidence: { is: { subjectUserId: null } } },
        { evidence: { is: { subjectUserId: { notIn: userIds } } } },
      ],
    },
    {
      OR: [
        { targetType: { not: ReportTargetType.EVENT } },
        {
          OR: [
            { eventId: null },
            {
              event: {
                is: { eventAccesses: { none: { userId: { in: userIds }, accessLevel: AccessLevel.ORGANIZER } } },
              },
            },
          ],
          formerOrganizers: { none: { userId: { in: userIds } } },
        },
      ],
    },
  ],
});

/** Whether the report is about someone on the platform's team, or was kept OPEN because it was. */
export const isModeratorReport = async (
  tx: Prisma.TransactionClient,
  report: { id: string; escalationReasons: ReportEscalation[] },
): Promise<boolean> =>
  report.escalationReasons.includes(ReportEscalation.TARGET_IS_MODERATOR) ||
  (await tx.report.count({ where: { AND: [{ id: report.id }, aboutAnyOf(await findTeam(tx))] } })) > 0;

/**
 * What is left of the reports a decision settles besides the one it is about:
 * those about a moderator close only by a verdict of their own
 * (docs/moderation.md §3). Were it otherwise, one that stays OPEN while the
 * rest close would tell its subject what it is for, since the serious ones do.
 *
 * It is part of the closing write itself, and no list of ids read before it: a
 * report filed in between then stays OPEN too.
 */
export const withoutModeratorReports = async (
  tx: Prisma.TransactionClient,
  settled: Prisma.ReportWhereInput,
): Promise<Prisma.ReportWhereInput> => {
  const team = await findTeam(tx);
  return team.length === 0 ? settled : { AND: [settled, aboutNoneOf(team)] };
};

/**
 * withoutModeratorReports for the decision itself. The ones it leaves OPEN go
 * to the platform, where another moderator decides them, and are marked
 * TARGET_IS_MODERATOR. That says why they are still open, and lets UPHOLD close
 * them whatever they are for, also once the role is gone.
 *
 * Run it before the closing write, and before the target goes.
 *
 * @returns What to close, and the reports it moved, for the caller to log once
 *   its transaction has committed (logEscalations).
 */
export const keepModeratorReports = async (
  tx: Prisma.TransactionClient,
  settled: Prisma.ReportWhereInput,
): Promise<{ settled: Prisma.ReportWhereInput; moved: EscalatedReport[] }> => {
  const team = await findTeam(tx);
  if (team.length === 0) return { settled, moved: [] };

  const { TARGET_IS_MODERATOR } = ReportEscalation;
  const kept = await tx.report.findMany({
    where: { AND: [{ status: ReportStatus.OPEN }, settled, aboutAnyOf(team)] },
    select: { id: true },
  });
  const ids = kept.map(({ id }) => id);
  const moved = await escalateToPlatform(tx, ids, TARGET_IS_MODERATOR);
  // The rest were with the platform already: only the mark may be missing.
  if (moved.length < ids.length) {
    await tx.report.updateMany({
      where: { id: { in: ids }, status: ReportStatus.OPEN, NOT: { escalationReasons: { has: TARGET_IS_MODERATOR } } },
      data: { escalationReasons: { push: TARGET_IS_MODERATOR } },
    });
  }
  return {
    settled: { AND: [settled, aboutNoneOf(team)] },
    moved: moved.map((report) => ({ ...report, movedAs: TARGET_IS_MODERATOR })),
  };
};
