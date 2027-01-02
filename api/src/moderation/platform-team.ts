import { PlatformRole, Prisma } from "generated/prisma/client";

/**
 * Which roles do the platform's moderation: every `/admin` route, and the rules
 * about a moderator's own case (docs/moderation.md §8). An admin does all a
 * moderator does, so "moderator" in the code and the docs means both. Asked
 * only through the exports below. A new role doesn't compile until it says
 * here which it is.
 */
const ON_PLATFORM_TEAM: Record<PlatformRole, boolean> = {
  [PlatformRole.MODERATOR]: true,
  [PlatformRole.ADMIN]: true,
};

export const isOnPlatformTeam = (role: PlatformRole | null | undefined): role is PlatformRole =>
  role != null && ON_PLATFORM_TEAM[role] === true;

/** The same rule as a filter on `User`. */
const PLATFORM_TEAM = {
  platformRole: { in: Object.values(PlatformRole).filter(isOnPlatformTeam) },
} satisfies Prisma.UserWhereInput;

/**
 * The moderators who can act. A suspended account can't reach /admin, and one
 * that is being deleted is leaving.
 */
export const findWorkingModeratorIds = async (db: Prisma.TransactionClient): Promise<string[]> => {
  const moderators = await db.user.findMany({
    where: { ...PLATFORM_TEAM, suspendedAt: null, deletionStartedAt: null },
    select: { id: true },
  });
  return moderators.map(({ id }) => id);
};

/**
 * The app accounts of a moderator, which every rule about their own case
 * compares with: who filed a report, who it is about and who organizes an event
 * are app accounts. None when they don't use the app, and then nothing is their
 * own case.
 */
export const findAccountIdsOf = (_db: Prisma.TransactionClient, moderatorId: string): Promise<string[]> =>
  Promise.resolve([moderatorId]);

/**
 * The app accounts of everyone on the team. Someone who is deleting their
 * account is leaving the team: their reports settle as anyone's do then.
 */
export const findTeamAccountIds = async (db: Prisma.TransactionClient): Promise<string[]> => {
  const team = await db.user.findMany({ where: { ...PLATFORM_TEAM, deletionStartedAt: null }, select: { id: true } });
  return team.map(({ id }) => id);
};

/** Whether the app account is one of the team's, which no moderator may suspend or delete. */
export const isTeamAccount = async (db: Prisma.TransactionClient, userId: string): Promise<boolean> =>
  (await db.user.count({ where: { ...PLATFORM_TEAM, id: userId } })) > 0;
