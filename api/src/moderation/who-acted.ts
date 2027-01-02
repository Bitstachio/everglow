import { ReportActorRole } from "generated/prisma/client";

/**
 * Who closed a report or removed a member, and in which capacity. For PLATFORM
 * the id is a staff member's, for the others an app user's. SYSTEM is nobody.
 */
export interface WhoActed {
  id: string;
  role: Exclude<ReportActorRole, typeof ReportActorRole.SYSTEM>;
}

/**
 * The columns that say so on a report. Staff and app users are in two tables,
 * so each has a column of its own, and the database refuses a row with both.
 * Nothing else picks between the two.
 */
export const resolvedBy = ({ id, role }: WhoActed) => ({
  closedByRole: role,
  ...(role === ReportActorRole.PLATFORM ? { resolvedByStaffId: id } : { resolvedById: id }),
});

/** resolvedBy for the ban a removed member gets. */
export const bannedBy = ({ id, role }: WhoActed) =>
  role === ReportActorRole.PLATFORM ? { bannedByStaffId: id } : { bannedById: id };
