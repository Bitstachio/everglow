import { Card } from "@/components/ui/card";
import { DecisionForm } from "@/features/reports/decision-form";
import { describeCase, describeClosing } from "@/features/reports/describe-report";
import { verdictsFor } from "@/features/reports/verdicts";
import type { Report } from "@/lib/api/reports";

type ReportDecisionProps = { report: Report; staffId: string; now: number };

export const ReportDecision = ({ report, staffId, now }: ReportDecisionProps) => {
  const isOpen = report.status === "OPEN";

  return (
    <Card title="Decision">
      <DecisionForm
        reportId={report.id}
        eventId={report.eventId}
        about={describeCase(report)}
        verdicts={isOpen ? verdictsFor(report, now) : []}
        closing={isOpen ? null : describeClosing(report, staffId)}
        // Everglow ends it by itself only with a dismissal or a restore.
        leavesReview={report.targetType === "EVENT" && report.closedReason === "PHOTO_REMOVED"}
      />
    </Card>
  );
};
