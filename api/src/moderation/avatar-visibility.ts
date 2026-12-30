import { Prisma, ReportStatus, ReportTargetType } from "generated/prisma/client";
import type { UserWithDetails } from "src/users/users.types";
import { PLATFORM_ONLY_REPORT_REASONS } from "./moderation.constants";

/**
 * Whose profile pictures the viewer must not see, in one query. A picture is
 * hidden while its owner is suspended, and while they have an OPEN
 * child-safety or intimate-image report that was filed when they had one:
 * nothing says whether a child-safety report is about the picture or about
 * what the person does, so each of them hides it. A picture set since then is
 * hidden too, as an event's new cover is (docs/moderation.md §5).
 *
 * People always see their own: it must not tell them about such a report.
 */
export const hiddenAvatarUserIds = async (
  db: Prisma.TransactionClient,
  viewerId: string,
  users: UserWithDetails[],
): Promise<Set<string>> => {
  const others = users.filter((user) => user.details?.avatarS3Key && user.id !== viewerId);
  const suspended = others.filter((user) => user.suspendedAt).map((user) => user.id);
  const active = others.filter((user) => !user.suspendedAt).map((user) => user.id);
  if (active.length === 0) return new Set(suspended);

  const reports = await db.report.findMany({
    where: {
      reportedUserId: { in: active },
      targetType: ReportTargetType.MEMBER,
      status: ReportStatus.OPEN,
      reason: { in: [...PLATFORM_ONLY_REPORT_REASONS] },
      evidence: { is: { objectS3Key: { not: null } } },
    },
    select: { reportedUserId: true },
  });
  return new Set([...suspended, ...reports.flatMap(({ reportedUserId }) => reportedUserId ?? [])]);
};
