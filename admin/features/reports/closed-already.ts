import "server-only";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { describeRefusal } from "@/features/changes/refusals";
import { describeClosing } from "@/features/reports/describe-report";
import { getAdminMe } from "@/lib/api/admin-me";
import { ApiError } from "@/lib/api/api-error";
import { getReport, isPartial, type Report } from "@/lib/api/reports";
import { serverNow } from "@/lib/time";

type Decision =
  { action: "REMOVE_PHOTO" | "DISMISS" | "UPHOLD" } | { action: "REMOVE_MEMBER"; photos: "KEEP" | "DELETE" };

/** How Everglow's API closes a report for each decision. */
const closings: Record<Decision["action"], Report["closedReason"][]> = {
  REMOVE_PHOTO: ["PHOTO_REMOVED"],
  REMOVE_MEMBER: ["MEMBER_REMOVED"],
  DISMISS: ["DISMISSED"],
  // It says what had been done before.
  UPHOLD: ["MEMBER_REMOVED", "ACCOUNT_SUSPENDED", "ACCOUNT_DELETED", "EVENT_SUSPENDED", "EVENT_DELETED"],
};

/** More than a decision and its repeat can take together. */
const JUST_NOW_MS = 2 * 60_000;

const isTheirDecision = (report: Report, staffId: string, decision: Decision) => {
  const { closedByRole, closedReason, resolvedById, resolvedAt } = report;
  if (closedByRole !== "PLATFORM" || resolvedById !== staffId || !closings[decision.action].includes(closedReason))
    return false;
  // The report doesn't say what became of the member's other photos. Closed a moment ago, it was this same choice.
  const isAllKnown = decision.action !== "REMOVE_MEMBER" || decision.photos === "KEEP";
  return isAllKnown || (resolvedAt !== null && serverNow() - Date.parse(resolvedAt) < JUST_NOW_MS);
};

/**
 * What to say when a report turns out to be closed: null when this decision did it. A browser sends a request again by
 * itself when the connection drops before the answer, so the second one can find what the first one did.
 */
export const answerForClosed = async (
  reportId: string,
  decision: Decision,
  error: ApiError,
): Promise<Refusal | null> => {
  try {
    const [report, staff] = await Promise.all([getReport(reportId), getAdminMe()]);
    if (isPartial(report) || report.status === "OPEN") return describeRefusal(error);
    if (isTheirDecision(report, staff.id, decision)) return null;
    return {
      message: `This report is closed already. ${describeClosing(report, staff.id)} Reload to see it.`,
      next: "reload",
    };
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    // It has become about them since they opened it. Then they may not hear what came of it.
    return describeRefusal(cause.code === "CANNOT_HANDLE_OWN_REPORT" ? cause : error);
  }
};
