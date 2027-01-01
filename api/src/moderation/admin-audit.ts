import { Prisma, ReportClosedReason, ReportHoldReason } from "generated/prisma/client";

/**
 * Each action with what its entry has to say. Ids, dates, counts, flags and
 * enum values only, since an entry is kept for good: never a name, a title, a
 * note, an authority reference or anything else a person wrote. It names an
 * account only when the action was on that account. Who filed a report and whom
 * it is about stay on the report, for as long as that is kept
 * (docs/moderation.md §7, §8).
 */
type AdminAction =
  | { action: "REPORT_VIEWED" | "REPORT_EVIDENCE_VIEWED"; reportId: string; eventId: string | null }
  | {
      action: "REPORT_DISMISSED" | "REPORT_PHOTO_REMOVED" | "REPORT_MEMBER_REMOVED";
      reportId: string;
      eventId: string | null;
      /** The removed member. */
      targetUserId: string | null;
      details: {
        /** The report itself and the others the verdict settled. */
        closedReports: number;
        deletedPhotos: number;
        /** Dismissing the event's last open report ended its review. */
        reviewLifted: boolean;
      };
    }
  | {
      action: "REPORT_UPHELD";
      reportId: string;
      eventId: string | null;
      details: {
        /** What had been done about the member or the event. */
        closedReason: ReportClosedReason;
        /** Whether a report to the authorities was on record by then. */
        authorityReported: boolean;
      };
    }
  | {
      action: "REPORT_HOLD_SET";
      reportId: string;
      eventId: string | null;
      details: { holdUntil: Date; holdReason: ReportHoldReason };
    }
  | {
      action: "REPORT_HOLD_RELEASED";
      reportId: string;
      eventId: string | null;
      /** Set when a report to the authorities keeps it held. */
      details: { holdUntil: Date | null };
    }
  | {
      action: "REPORT_AUTHORITY_REPORTED";
      reportId: string;
      eventId: string | null;
      /** Whether another number was replaced: it is gone for good, and neither may be kept here. */
      details: { authorityReportedAt: Date; holdUntil: Date | null; referenceReplaced: boolean };
    }
  | { action: "EVENT_EDITED"; eventId: string; details: { titleChanged: boolean } }
  /** Which cover it was, as opaque as staff see it (coverVersionOf). Entries from before this was recorded have none. */
  | { action: "EVENT_COVER_REMOVED"; eventId: string; details: { coverVersion: string } }
  | { action: "EVENT_REVIEW_LIFTED"; eventId: string }
  | { action: "EVENT_SUSPENDED"; eventId: string; details: { closedReports: number } }
  | {
      action: "EVENT_RESTORED";
      eventId: string;
      /** The closing date, when the gallery got back days it had lost; null when the date didn't change. */
      details: { closedReports: number; galleryClosesAt: Date | null };
    }
  | { action: "EVENT_DELETED"; eventId: string; details: { closedReports: number; deletedPhotos: number } }
  | {
      action: "ACCOUNT_SUSPENDED";
      targetUserId: string;
      /** Events left with nobody to run them are suspended with the account. */
      details: { closedReports: number; suspendedEvents: number };
    }
  | { action: "ACCOUNT_UNSUSPENDED" | "ACCOUNT_DELETED"; targetUserId: string }
  /** Which picture it was, as opaque as staff see it (pictureVersionOf). */
  | {
      action: "ACCOUNT_PICTURE_VIEWED" | "ACCOUNT_PICTURE_REMOVED";
      targetUserId: string;
      details: { pictureVersion: string };
    };

export type AdminAuditRecord = AdminAction & {
  /** The moderator or admin who acted. */
  actorId: string;
};

/**
 * Writes one entry of the permanent audit log (docs/moderation.md §8). The
 * log line with `audit: true` stays next to it: alerts read that one.
 *
 * - An action that changes data passes its own transaction, so the change and
 *   its entry are saved together or not at all.
 * - One that only looks passes the client, and waits for the entry before it
 *   hands anything out: what can't be recorded isn't shown.
 *
 * The database refuses to change or delete an entry.
 */
export const recordAdminAction = async (db: Prisma.TransactionClient, record: AdminAuditRecord): Promise<void> => {
  await db.adminAuditEntry.create({ data: record });
};
