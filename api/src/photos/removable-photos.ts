import { Prisma, ReportStatus } from "generated/prisma/client";
import { NOT_HELD_BY_PLATFORM } from "src/moderation/pending-moderation";

/** What a decision that isn't made yet would settle. */
export interface SettledFirst {
  /** The OPEN reports it would close. */
  reportIds: string[];
  /** Whether it would end the event's review. */
  review: boolean;
  /** Whether it would end the event's suspension. */
  suspension?: boolean;
}

/**
 * The photos a closed gallery no longer holds: every one without an OPEN
 * report, in an event that is neither under review nor suspended. A reported
 * photo stays as evidence until its reports are closed, and every photo of an
 * event the platform holds stays until it lets go: a suspension can turn out to
 * be wrong (docs/moderation.md §7).
 *
 * The one place that says so: the close job deletes by it, and with
 * `settledFirst` it says what the job would delete after a decision, so a
 * moderator is warned before making it. Something else that holds photos
 * belongs here, for both.
 */
export const removablePhotos = (settledFirst?: SettledFirst): Prisma.PhotoWhereInput => ({
  reports: {
    none: { status: ReportStatus.OPEN, ...(settledFirst && { id: { notIn: settledFirst.reportIds } }) },
  },
  event: {
    ...NOT_HELD_BY_PLATFORM,
    ...(settledFirst?.review && { underReviewAt: undefined }),
    ...(settledFirst?.suspension && { suspendedAt: undefined }),
  },
});
