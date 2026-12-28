import { PlatformRole, Prisma } from "generated/prisma/client";

/**
 * Which roles do the platform's moderation: every `/admin` route, and the rules
 * about a moderator's own case (docs/moderation.md §8). An admin does all a
 * moderator does, so "moderator" in the code and the docs means both. Asked
 * only through the two exports below. A new role doesn't compile until it says
 * here which it is.
 */
const ON_PLATFORM_TEAM: Record<PlatformRole, boolean> = {
  [PlatformRole.MODERATOR]: true,
  [PlatformRole.ADMIN]: true,
};

export const isOnPlatformTeam = (role: PlatformRole | null | undefined): role is PlatformRole =>
  role != null && ON_PLATFORM_TEAM[role] === true;

/** The same rule as a filter on `User`. */
export const PLATFORM_TEAM = {
  platformRole: { in: Object.values(PlatformRole).filter(isOnPlatformTeam) },
} satisfies Prisma.UserWhereInput;
