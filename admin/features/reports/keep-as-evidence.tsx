import { Card } from "@/components/ui/card";
import { DetailsList } from "@/components/ui/details-list";
import { DateTime, EndTime } from "@/components/ui/time";
import { HoldActions } from "@/features/reports/hold-actions";
import { describeCase, nameTarget } from "@/features/reports/describe-report";
import { canRelease, type HoldReason, holdReasonLabels, isHeld, keptAfterRelease } from "@/features/reports/holds";
import type { Report } from "@/lib/api/reports";
import { confirmWord } from "@/lib/confirm-word";

/** Where to start when it isn't held yet: a hold is most often asked for by the police. */
const usualReason = ({ holdReason, reason }: Report): HoldReason => {
  if (holdReason && holdReason !== "UNKNOWN") return holdReason;
  if (reason === "CHILD_SAFETY") return "CHILD_SAFETY";
  return reason === "NON_CONSENSUAL_INTIMATE_IMAGE" ? "INTIMATE_IMAGE" : "LAW_ENFORCEMENT";
};

export const KeepAsEvidence = ({ report, now }: { report: Report; now: number }) => {
  const { holdUntil, holdReason, authorityReportedAt, authorityReference } = report;
  const heldUntil = isHeld(report, now) ? holdUntil : null;
  const keptUntil = keptAfterRelease(report, now);
  // Nobody should shorten or end a hold without knowing what it is for. One that is over can't be sent back either.
  const isUnknownHold = holdReason === "UNKNOWN";
  const details = [
    ...(heldUntil ? [{ label: "Held Until", value: <EndTime at={heldUntil} /> }] : []),
    ...(heldUntil && holdReason
      ? [
          {
            label: "Reason",
            value: holdReason === "UNKNOWN" ? "Newer than this dashboard" : holdReasonLabels[holdReason],
          },
        ]
      : []),
    ...(authorityReportedAt ? [{ label: "Reported On", value: <DateTime at={authorityReportedAt} /> }] : []),
    ...(authorityReference ? [{ label: "Report Number", value: authorityReference }] : []),
  ];

  return (
    <Card
      title="Keep as Evidence"
      description={
        heldUntil
          ? "A hold keeps this report and its evidence, even after it closes."
          : "Closed reports are deleted after a year. A hold keeps this one longer, up to 3 years."
      }
    >
      {details.length > 0 && <DetailsList details={details} />}
      <HoldActions
        reportId={report.id}
        about={`Report on: ${describeCase(report)}`}
        target={nameTarget(report)}
        finalWord={confirmWord(report.eventTitle, "Release Hold")}
        heldUntil={heldUntil}
        change={isUnknownHold ? null : { status: report.status, holdUntil, holdReason, authorityReportedAt }}
        release={
          canRelease(report, now) && holdUntil && holdReason && !isUnknownHold
            ? { status: report.status, holdUntil, holdReason, authorityReportedAt }
            : null
        }
        keptUntil={keptUntil}
        isChildSafety={report.reason === "CHILD_SAFETY"}
        isCopyDeleted={
          report.reason === "NON_CONSENSUAL_INTIMATE_IMAGE" && report.status === "ACTIONED" && keptUntil === null
        }
        now={now}
        reason={usualReason(report)}
        recorded={{ authorityReference, authorityReportedAt }}
      />
      {isUnknownHold && (
        <p className="text-[13px] leading-4.5 text-pretty text-gray-900">
          This hold can be changed or released once the dashboard is updated.
        </p>
      )}
      <p className="text-[13px] leading-4.5 text-pretty text-gray-900">
        Record a CyberTipline, Cybertip.ca or police number here. The report is then held for at least a year.
      </p>
    </Card>
  );
};
