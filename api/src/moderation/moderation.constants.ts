import { Prisma, ReportClosedReason, ReportReason, ReportStatus, ReportTargetType } from "generated/prisma/client";

// Matches Report.note VarChar(500) in the Prisma schema.
export const REPORT_NOTE_MAX_LENGTH = 500;

// Control characters other than a newline, which a note must not contain:
// Postgres refuses a NUL in text, and the others have no place in a note.
export const REPORT_NOTE_PATTERN = /^(?:\n|\P{Cc})*$/u;

// How long after a dismissal the same reporter can't report the same target
// again (409 REPORT_RECENTLY_DISMISSED, docs/moderation.md §2). A week covers
// most rolls, so a dismissed report can't come straight back to hide the photo
// again or to run out the organizers' 24 hours and reach the platform.
export const REPORT_DISMISSAL_COOLDOWN_DAYS = 7;

// New reports one member may file in one event in any
// REPORT_DAILY_LIMIT_WINDOW_HOURS, unless REPORT_DAILY_LIMIT says otherwise
// (429 REPORT_DAILY_LIMIT_REACHED, docs/moderation.md §2). Far more than a
// person with real concerns needs, and few enough that one member can't bury
// the organizers. PLATFORM_ONLY_REPORT_REASONS are never limited nor counted.
export const DEFAULT_REPORT_DAILY_LIMIT = 20;
export const REPORT_DAILY_LIMIT_WINDOW_HOURS = 24;

// OPEN reports on one photo, each by a different member, that hide it from
// everyone but the event's organizers. Three keeps a single member, or a pair
// acting together, from taking a photo down for the whole event.
export const REPORT_HIDE_THRESHOLD = 3;

// An event with fewer than REPORT_HIDE_THRESHOLD members besides the uploader
// could never reach it, so two reports are enough there. Never one: a lone
// report only ever hides the photo from its reporter.
export const SMALL_EVENT_REPORT_HIDE_THRESHOLD = 2;

/** The hide threshold for an event of `memberCount` members, uploader included. */
export const reportHideThreshold = (memberCount: number): number =>
  memberCount - 1 < REPORT_HIDE_THRESHOLD ? SMALL_EVENT_REPORT_HIDE_THRESHOLD : REPORT_HIDE_THRESHOLD;

// The share of an event's members whose OPEN event reports, none of them
// severe, put the event under review. A floor of reportHideThreshold keeps
// small events as they are; above 30 members it grows, so a few members of a
// large event cannot pause it with spam reports (docs/moderation.md).
export const UNDER_REVIEW_MEMBER_SHARE = 0.1;

// Reasons that only the platform handles (docs/moderation.md §2): organizers
// never see these reports nor the photo or cover they are about, which is
// hidden from everyone at once. Looking at such an image is not a wedding
// host's job, and the host may be the one who posted it.
export const PLATFORM_ONLY_REPORT_REASONS: readonly ReportReason[] = [
  ReportReason.CHILD_SAFETY,
  ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
];

/**
 * What a decision about something else may close. A child-safety report closes
 * only by a verdict on it, or on another child-safety report about the same
 * photo or member (docs/moderation.md §3): each one may have to be reported to
 * the authorities by law, so none may close without someone deciding that.
 */
export const NOT_CHILD_SAFETY = {
  reason: { not: ReportReason.CHILD_SAFETY },
} satisfies Prisma.ReportWhereInput;

/**
 * What suspending an account, deleting an event or removing a member may close.
 * Besides the child-safety reports, an intimate-image one about a person stays
 * OPEN: it is about their profile picture, which outlives all three, and
 * closing it as right would count the picture as a removed intimate image
 * though nobody judged it (docs/moderation.md §7).
 */
export const NOT_JUDGED_ON_ITS_OWN = {
  ...NOT_CHILD_SAFETY,
  NOT: { reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE, targetType: ReportTargetType.MEMBER },
} satisfies Prisma.ReportWhereInput;

// Reasons that hide a photo from every non-organizer after a single OPEN
// report, and that are escalated to the platform owner whatever the
// organizers do. The harm of leaving such a photo up in a private album
// outweighs the cost of a wrong report, which a dismissal undoes.
export const SEVERE_REPORT_REASONS: readonly ReportReason[] = [
  ReportReason.NUDITY_OR_SEXUAL,
  ReportReason.VIOLENCE,
  ...PLATFORM_ONLY_REPORT_REASONS,
];

// How long a child-safety report and its evidence are held from the moment
// it is filed: the preservation US law asks for once it is reported to NCMEC
// (18 U.S.C. §2258A(h)). The platform extends it from the submission date.
export const CHILD_SAFETY_HOLD_DAYS = 365;

/** How serious the OPEN event reports on an event are, for underReviewThreshold. */
export type EventReportSeverity = "none" | "severe" | "platform_only";

/**
 * OPEN event reports that put an event of `memberCount` members under review.
 * A child-safety or intimate-image report alone is enough; any other severe
 * report among them keeps it at the photo hide threshold.
 */
export const underReviewThreshold = (memberCount: number, severity: EventReportSeverity): number => {
  if (severity === "platform_only") return 1;
  const floor = reportHideThreshold(memberCount);
  return severity === "severe" ? floor : Math.max(floor, Math.ceil(memberCount * UNDER_REVIEW_MEMBER_SHARE));
};

// What an organizer does with a report. Every action closes all OPEN reports
// on the same target, not just the one acted on (docs/moderation.md).
export const REPORT_RESOLUTION_ACTIONS = {
  REMOVE_PHOTO: "REMOVE_PHOTO",
  REMOVE_MEMBER: "REMOVE_MEMBER",
  DISMISS: "DISMISS",
} as const;

export type ReportResolutionAction = (typeof REPORT_RESOLUTION_ACTIONS)[keyof typeof REPORT_RESOLUTION_ACTIONS];

/**
 * What a platform moderator does with one: the same, and UPHOLD for a report
 * about a member or an event that has been dealt with already, when it is for
 * child safety or about a moderator (PlatformUpholdService).
 */
export const PLATFORM_RESOLUTION_ACTIONS = { ...REPORT_RESOLUTION_ACTIONS, UPHOLD: "UPHOLD" } as const;

export type PlatformResolutionAction = (typeof PLATFORM_RESOLUTION_ACTIONS)[keyof typeof PLATFORM_RESOLUTION_ACTIONS];

/** The status a report ends up in for each action. */
export const RESOLUTION_STATUS: Record<ReportResolutionAction, ReportStatus> = {
  REMOVE_PHOTO: ReportStatus.ACTIONED,
  REMOVE_MEMBER: ReportStatus.ACTIONED,
  DISMISS: ReportStatus.DISMISSED,
};

/** Why a verdict closes the reports it settles (docs/moderation.md §3). */
export const RESOLUTION_CLOSED_REASON: Record<ReportResolutionAction, ReportClosedReason> = {
  REMOVE_PHOTO: ReportClosedReason.PHOTO_REMOVED,
  REMOVE_MEMBER: ReportClosedReason.MEMBER_REMOVED,
  DISMISS: ReportClosedReason.DISMISSED,
};

// Organizers have this long to act on a report before it moves to the
// platform, and the platform this long before it is told the report is overdue
// (docs/moderation.md §3, §9).
export const STALE_REPORT_AFTER_HOURS = 24;

// How many overdue report ids one alert line lists; the count is always exact.
export const STALE_REPORT_SAMPLE_SIZE = 20;
