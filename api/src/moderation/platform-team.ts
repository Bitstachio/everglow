import { PlatformRole, Prisma, Staff } from "generated/prisma/client";
import { hashProviderSub } from "src/users/deleted-provider-sub";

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

const isOnPlatformTeam = (role: PlatformRole): boolean => ON_PLATFORM_TEAM[role] === true;

/** The staff who may use /admin. Everyone else is kept only for what they decided. */
const WORKING_MODERATOR = {
  disabledAt: null,
  role: { in: Object.values(PlatformRole).filter(isOnPlatformTeam) },
} satisfies Prisma.StaffWhereInput;

/** The moderator with this id or this sign-in, or null when nobody who may use /admin has it. */
export const findWorkingModerator = (
  db: Prisma.TransactionClient,
  who: { id: string } | { providerSub: string },
): Promise<Pick<Staff, "id" | "name" | "role"> | null> =>
  db.staff.findFirst({ where: { ...WORKING_MODERATOR, ...who }, select: { id: true, name: true, role: true } });

export const findWorkingModeratorIds = async (db: Prisma.TransactionClient): Promise<string[]> => {
  const moderators = await db.staff.findMany({ where: WORKING_MODERATOR, select: { id: true } });
  return moderators.map(({ id }) => id);
};

/**
 * The app accounts of a moderator, which every rule about their own case
 * compares with: who filed a report, who it is about and who organizes an event
 * are app accounts. None when they don't use the app, and then nothing is their
 * own case.
 *
 * Found by their sign-in, which is the same in both, so nobody has to enter a
 * link or can leave one out. Someone who uses the app with another sign-in
 * isn't recognised. A deleted account counts while its tombstone is kept: a
 * report still knows whose photo it was about, and deleting the account must
 * not open it to them.
 */
export const findAccountIdsOf = async (db: Prisma.TransactionClient, moderatorId: string): Promise<string[]> => {
  const { providerSub } = await db.staff.findUniqueOrThrow({
    where: { id: moderatorId },
    select: { providerSub: true },
  });
  // In this order: an account deleted in between is then in the second.
  const account = await db.user.findUnique({ where: { providerSub }, select: { id: true } });
  const deleted = await db.deletedProviderSub.findUnique({
    where: { providerSubHash: hashProviderSub(providerSub) },
    select: { formerUserId: true },
  });
  return [account?.id, deleted?.formerUserId].filter((id) => id !== undefined);
};

/**
 * The app accounts of everyone on the team. Someone who is deleting their
 * account is leaving the app: their reports settle as anyone's do then.
 */
export const findTeamAccountIds = async (db: Prisma.TransactionClient): Promise<string[]> => {
  const team = await db.staff.findMany({ where: WORKING_MODERATOR, select: { providerSub: true } });
  if (team.length === 0) return [];
  const accounts = await db.user.findMany({
    where: { providerSub: { in: team.map(({ providerSub }) => providerSub) }, deletionStartedAt: null },
    select: { id: true },
  });
  return accounts.map(({ id }) => id);
};

/** Whether the app account with this sign-in is one of the team's, which no moderator may suspend or delete. */
export const isTeamAccount = async (db: Prisma.TransactionClient, providerSub: string): Promise<boolean> =>
  (await findWorkingModerator(db, { providerSub })) !== null;
