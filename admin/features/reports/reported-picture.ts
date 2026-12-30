import type { Report } from "@/lib/api/reports";

type Reported = Pick<Report, "targetType" | "reason" | "evidence" | "memberHasAnotherPicture">;

/**
 * Whether a report about a member keeps their profile picture. The API answers memberHasAnotherPicture only then. Once
 * the account is gone it can't, and our copy or its fingerprint tells. An intimate-image report is only taken with one.
 */
export const keepsPicture = ({ targetType, reason, evidence, memberHasAnotherPicture }: Reported) =>
  targetType === "MEMBER" &&
  (reason === "NON_CONSENSUAL_INTIMATE_IMAGE" ||
    memberHasAnotherPicture !== null ||
    evidence?.quarantined === true ||
    Boolean(evidence?.sha256));

/** A verdict on these is one on the picture, so a dismissal counts for the same picture in every event. */
export const isAboutPicture = (report: Reported) =>
  keepsPicture(report) && (report.reason === "NON_CONSENSUAL_INTIMATE_IMAGE" || report.reason === "NUDITY_OR_SEXUAL");
