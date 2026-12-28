import type { ReactNode } from "react";
import { DateTime, EndTime } from "@/components/ui/time";
import { AccountName, PersonLine } from "@/features/audit-log/audit-person";
import { holdReasonLabels } from "@/features/reports/holds";
import type { AuditEntry } from "@/lib/api/audit-log";

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? "" : "s"}`;

const holdReasonOf = (reason: NonNullable<AuditEntry["details"]>["holdReason"]) =>
  !reason || reason === "UNKNOWN" ? null : holdReasonLabels[reason];

/** What the action's own fields say, a sentence each. */
const sentencesOf = ({ action, report, account, ownCase, details }: AuditEntry): ReactNode[] => {
  const {
    closedReports = 0,
    deletedPhotos = 0,
    suspendedEvents = 0,
    reviewLifted,
    holdUntil,
    holdReason,
    authorityReportedAt,
    authorityReported,
    referenceReplaced,
    titleChanged,
    descriptionChanged,
    galleryClosesAt,
  } = details ?? {};
  const changed = [titleChanged && "title", descriptionChanged && "description"].filter(Boolean);
  const why = holdReasonOf(holdReason);

  return [
    report && account && (
      <>
        Member: <AccountName person={account} />{" "}
        {account.name && account.username ? `(@${account.username}).` : <PersonLine person={account} />}
      </>
    ),
    authorityReportedAt && (
      <>
        Sent <DateTime at={authorityReportedAt} />.
      </>
    ),
    referenceReplaced && "It replaced another report number.",
    // Nobody has to have sent one, but whoever reads this later should know.
    authorityReported === false && "No report to the authorities was on record.",
    holdUntil && (
      <>
        {action === "REPORT_HOLD_RELEASED" ? "Still kept until" : "Kept until"} <EndTime at={holdUntil} />
        {action === "REPORT_HOLD_RELEASED" && ", because it went to the authorities"}.
      </>
    ),
    why && `Reason: ${why.toLowerCase()}.`,
    changed.length > 0 && `New ${changed.join(" and ")}.`,
    // A verdict always closes the report it is on, so only the others are news.
    closedReports > (report ? 1 : 0) && `${count(closedReports, "report")} closed${report ? " together" : ""}.`,
    deletedPhotos > 0 && `${count(deletedPhotos, "photo")} deleted.`,
    suspendedEvents > 0 && `${count(suspendedEvents, "event")} suspended with it, left with nobody to run them.`,
    galleryClosesAt && (
      <>
        Its gallery got days back and now closes <DateTime at={galleryClosesAt} />.
      </>
    ),
    reviewLifted && "The event’s review ended.",
    ownCase && <span className="text-amber-900">Their own case, with nobody else to take it.</span>,
  ].filter(Boolean);
};

export const EntryDetails = ({ entry }: { entry: AuditEntry }) => {
  const sentences = sentencesOf(entry);
  return (
    sentences.length > 0 && (
      <span className="text-[13px] leading-4.5 text-pretty text-gray-900">
        {sentences.map((sentence, index) => (
          <span key={index}>
            {index > 0 && " "}
            {sentence}
          </span>
        ))}
      </span>
    )
  );
};
