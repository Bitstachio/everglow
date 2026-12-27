import { formatValue } from "@/components/charts/format";
import { reasonLabels } from "@/features/reports/describe-report";

const labels: Record<string, string> = reasonLabels;

/** Everglow can add a reason before it has a name here. "SELF_HARM" then reads "Self harm". */
export const reasonName = (reason: string) =>
  labels[reason] ?? (reason.charAt(0) + reason.slice(1).toLowerCase()).replaceAll("_", " ");

/** Said wherever reports are listed by reason, so that nobody wonders why the numbers don't add up. */
export const aboutCallerWords = (reports: number) => {
  if (reports === 0) return "";
  return reports === 1
    ? "1 report about you is not included."
    : `${formatValue(reports)} reports about you are not included.`;
};
