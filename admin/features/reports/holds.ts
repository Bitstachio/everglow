import type { Report } from "@/lib/api/reports";
import { DAY, dayOf, HOUR } from "@/lib/time";

export type HoldReason = Exclude<Report["holdReason"], "UNKNOWN" | null>;

export const holdReasonLabels: Record<HoldReason, string> = {
  CHILD_SAFETY: "Child safety",
  INTIMATE_IMAGE: "Intimate image",
  LAW_ENFORCEMENT: "Police or a preservation request",
  LEGAL: "Legal advice or a court case",
};

/** The day on which the clocks go back. */
const LONGEST_DAY = DAY + HOUR;

/** The API keeps a report this long after it went to the authorities, whatever else is set. */
const AUTHORITY_HOLD = 365 * DAY;

type Held = Pick<Report, "holdUntil" | "authorityReportedAt">;

export const isHeld = ({ holdUntil }: Pick<Held, "holdUntil">, now: number) =>
  holdUntil !== null && Date.parse(holdUntil) > now;

/** Until when a release would still leave the report held, or null when a release ends the hold. */
export const keptAfterRelease = ({ authorityReportedAt }: Held, now: number) => {
  if (!authorityReportedAt) return null;
  const until = Date.parse(authorityReportedAt) + AUTHORITY_HOLD;
  return until > now ? new Date(until).toISOString() : null;
};

/** Whether releasing the hold would change anything. */
export const canRelease = (report: Held, now: number) => {
  if (!isHeld(report, now)) return false;
  const kept = keptAfterRelease(report, now);
  return kept === null || Date.parse(report.holdUntil!) - Date.parse(kept) > DAY;
};

/**
 * The days a hold can end on where the moderator is, so only for the browser. The API takes at most 3 years, to the
 * minute, so the last one is the day before.
 */
export const holdDays = (now: number) => {
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 3);
  // A preservation request asks for 90 days.
  return { first: dayOf(now + DAY), usual: dayOf(now + 90 * DAY), last: dayOf(latest.getTime() - LONGEST_DAY) };
};
