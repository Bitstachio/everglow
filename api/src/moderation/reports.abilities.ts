import { AbilityBuilder } from "@casl/ability";
import { AccessLevel, ReportTargetType } from "generated/prisma/client";
import { PLATFORM_ONLY_REPORT_REASONS } from "./moderation.constants";
import { AbilityUserContext, AppAbility } from "src/casl/ability.types";

export const REPORT_ACTIONS = {
  READ: "read",
  CREATE: "create",
  UPDATE: "update",
} as const;

export const REPORT_SUBJECT = "Report" as const;

export type ReportAction = (typeof REPORT_ACTIONS)[keyof typeof REPORT_ACTIONS];

/**
 * What an organizer may read and resolve: the event's reports about photos and
 * members. Reports about the event itself are about their own content, and
 * child-safety and intimate-image reports are not a host's to look at, so
 * both go to the platform only (docs/moderation.md §2). Nor does an organizer
 * see a report about themselves or their own photo: its note and time could
 * tell them who filed it (§3). The rule stays a Prisma filter for
 * accessibleBy, and `not` alone would drop rows whose subject has deleted
 * their account (null), so the null is spelled out.
 */
export const organizerReviewable = (userId: string) => ({
  targetType: { in: [ReportTargetType.PHOTO, ReportTargetType.MEMBER] },
  reason: { notIn: [...PLATFORM_ONLY_REPORT_REASONS] },
  event: { is: { eventAccesses: { some: { userId, accessLevel: AccessLevel.ORGANIZER } } } },
  OR: [{ reportedUserId: null }, { reportedUserId: { not: userId } }],
});

export const defineReportAbilities = (can: AbilityBuilder<AppAbility>["can"], user: AbilityUserContext): void => {
  if (!user.isOnboarded) return;

  // Any member, viewers included, can file a report in their own name.
  can(REPORT_ACTIONS.CREATE, REPORT_SUBJECT, {
    reporterId: user.id,
    event: { is: { eventAccesses: { some: { userId: user.id } } } },
  });

  can(REPORT_ACTIONS.READ, REPORT_SUBJECT, organizerReviewable(user.id));
  can(REPORT_ACTIONS.UPDATE, REPORT_SUBJECT, organizerReviewable(user.id));
};
