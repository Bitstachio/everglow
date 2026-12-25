import "server-only";
import { ApiError } from "@/lib/api/api-error";
import { getReport, isPartial, type PartialReport, type Report } from "@/lib/api/reports";

type Opened =
  | { status: "open-to-you"; report: Report }
  | { status: "partial"; report: PartialReport }
  | { status: "about-you" }
  | { status: "not-found" };

/** Opens a report, which the API logs. Two refusals have an answer of their own; anything else is an error. */
export const openReport = async (reportId: string): Promise<Opened> => {
  try {
    const report = await getReport(reportId);
    return isPartial(report) ? { status: "partial", report } : { status: "open-to-you", report };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "CANNOT_HANDLE_OWN_REPORT") return { status: "about-you" };
    if (error.status === 404 && error.code === "NOT_FOUND") return { status: "not-found" };
    throw error;
  }
};
