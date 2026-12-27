import type { TimelineEntry } from "@/components/ui/timeline";
import {
  describeClosing,
  describeEscalations,
  describeOutcome,
  isModeratorsOnly,
  reasonLabels,
} from "@/features/reports/describe-report";
import type { Report } from "@/lib/api/reports";

const things = { PHOTO: "photo", EVENT: "cover", MEMBER: null };

/** Whom a report hides its photo or cover from while it is open. A member isn't hidden by a report. */
const hiddenFrom = ({ targetType, reason }: Pick<Report, "targetType" | "reason">) => {
  const thing = things[targetType];
  if (!thing) return "";
  if (isModeratorsOnly(reason)) return ` The ${thing} was hidden from everyone at once.`;
  return reason === "NUDITY_OR_SEXUAL" || reason === "VIOLENCE"
    ? ` The ${thing} was hidden at once from everyone but the organizers.`
    : ` The ${thing} was hidden from the person who filed it.`;
};

/** What the report itself says about its past. Who opened it, and when, is only in the API's log. */
export const historyOf = (report: Report, staffId: string): TimelineEntry[] => {
  const { createdAt, escalatedAt, authorityReportedAt, resolvedAt, status } = report;
  const entries: TimelineEntry[] = [
    {
      at: createdAt,
      title: "Report Filed",
      description: `Reason: ${reasonLabels[report.reason].toLowerCase()}.${hiddenFrom(report)}`,
    },
  ];

  if (escalatedAt) {
    entries.push({
      at: escalatedAt,
      title: "Reached the Platform Queue",
      description: describeEscalations(report).join(" "),
    });
  }
  if (authorityReportedAt) {
    entries.push({
      at: authorityReportedAt,
      title: "Reported to the Authorities",
      description: "The report and its evidence are kept for at least a year from then.",
    });
  }
  if (resolvedAt && status !== "OPEN") {
    entries.push({
      at: resolvedAt,
      title: `Closed: ${describeOutcome(status)}`,
      description: describeClosing(report, staffId),
    });
  }

  // Someone can report to the authorities after the report has closed, or have done so before it reached the queue.
  return entries.sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
};
