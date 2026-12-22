import { Prisma, ReportStatus } from "generated/prisma/client";

/** What a decision that isn't made yet would settle. */
export interface SettledFirst {
  /** The OPEN reports it would close. */
  reportIds: string[];
  /** Whether it would end the event's review. */
  review: boolean;
}

/**
 * The photos a closed gallery no longer holds: every one without an OPEN
 * report, in an event that isn't under review. A reported photo stays as
 * evidence until its reports are closed, and every photo of an event under
 * review stays until the platform lifts it (docs/moderation.md §7).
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
  event: { ...(!settledFirst?.review && { underReviewAt: null }) },
});
