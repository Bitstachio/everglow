import type { AdminAuditAction } from "@/lib/api/generated";

/** What someone did, for the list and its filter, in the filter's order. */
export const actionLabels: Record<AdminAuditAction, string> = {
  REPORT_VIEWED: "Opened a report",
  REPORT_EVIDENCE_VIEWED: "Viewed a reported photo",
  REPORT_DISMISSED: "Dismissed a report",
  REPORT_PHOTO_REMOVED: "Removed a reported photo",
  REPORT_MEMBER_REMOVED: "Removed a reported member",
  REPORT_UPHELD: "Upheld a report",
  REPORT_HOLD_SET: "Set a hold on a report",
  REPORT_HOLD_RELEASED: "Released a hold on a report",
  REPORT_AUTHORITY_REPORTED: "Recorded a report to the authorities",
  EVENT_EDITED: "Changed an event’s text",
  EVENT_COVER_REMOVED: "Removed an event’s cover",
  EVENT_SUSPENDED: "Suspended an event",
  EVENT_RESTORED: "Restored an event",
  EVENT_REVIEW_LIFTED: "Ended an event’s review",
  EVENT_DELETED: "Deleted an event",
  ACCOUNT_SUSPENDED: "Suspended an account",
  ACCOUNT_UNSUSPENDED: "Ended an account’s suspension",
  ACCOUNT_DELETED: "Deleted an account",
  ACCOUNT_PICTURE_VIEWED: "Viewed a profile picture",
  ACCOUNT_PICTURE_REMOVED: "Removed a profile picture",
};
