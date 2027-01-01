import { Card } from "@/components/ui/card";
import { CopyId } from "@/components/ui/copy-id";
import { DetailsList } from "@/components/ui/details-list";
import { describeSubject, targetNouns } from "@/features/reports/describe-report";
import { ReportedAccount, reportedAccountId } from "@/features/reports/reported-account";
import { ReportedEvent } from "@/features/reports/reported-event";
import { keepsPicture } from "@/features/reports/reported-picture";
import type { Report } from "@/lib/api/reports";

const subjects = { PHOTO: "Added By", MEMBER: "Member", EVENT: "Cover Set By" };
const queues = { PLATFORM: "Platform", ORGANIZERS: "Organizers" };

/** "Photo, JPEG, 3.4 MB". */
const describeFile = (report: Report) => {
  const { targetType, photoId, evidence } = report;
  // Not a file: a report about a member can keep their picture as well.
  if (targetType === "MEMBER") return keepsPicture(report) ? "Member, with their profile picture" : targetNouns.MEMBER;
  const format = evidence?.contentType?.replace(/^image\//, "").toUpperCase();
  const size = evidence?.sizeBytes ? `${(evidence.sizeBytes / 1024 / 1024).toFixed(1)} MB` : null;
  const kind = targetType === "PHOTO" && !photoId ? "Photo (deleted)" : targetNouns[targetType];
  return [kind, format, size].filter(Boolean).join(", ");
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const accountHref = (id: string | null) => (id ? `/accounts/${id}` : undefined);

/**
 * Whether the reporter's account may be one click away. A moderator can open a report about themselves when nobody else
 * can take it, and a link would tell them who filed it. A report about an event is also about everyone who organizes
 * it, which it doesn't say, so none of those link.
 */
const mayLeadToReporter = ({ targetType, reportedUserId, evidence }: Report, staffId: string) =>
  targetType !== "EVENT" && reportedUserId !== staffId && evidence?.subjectUserId !== staffId;

export const ReportDetails = ({ report, staffId }: { report: Report; staffId: string }) => {
  const subjectId = report.reportedUserId ?? report.evidence?.subjectUserId;
  // An event report names someone only when the event had a cover.
  const hasSubject = report.targetType !== "EVENT" || Boolean(report.evidence?.subjectUserId);

  return (
    <Card title="Details">
      <DetailsList
        details={[
          { label: "Reported", value: describeFile(report) },
          { label: "Event", value: <ReportedEvent report={report} /> },
          ...(hasSubject
            ? [
                {
                  label: subjects[report.targetType],
                  value: <ReportedAccount report={report} name={capitalized(describeSubject(report))} />,
                },
              ]
            : []),
          ...(subjectId
            ? [
                {
                  label: "Their Account ID",
                  value: <CopyId id={subjectId} of="Account" href={accountHref(reportedAccountId(report))} />,
                },
              ]
            : []),
          {
            label: "Reporter’s Account ID",
            value: report.reporterId ? (
              <CopyId
                id={report.reporterId}
                of="Reporter’s Account"
                href={mayLeadToReporter(report, staffId) ? accountHref(report.reporterId) : undefined}
              />
            ) : (
              "A deleted account"
            ),
          },
          { label: "Queue", value: queues[report.queue] },
          { label: "Report ID", value: <CopyId id={report.id} of="Report" /> },
        ]}
      />
      <div className="flex flex-col gap-1">
        <h3 className="text-[13px] leading-4.5 text-gray-900">Reporter’s Note</h3>
        {report.note ? (
          <blockquote className="max-w-[80ch] text-pretty wrap-anywhere whitespace-pre-wrap">
            “{report.note}”
          </blockquote>
        ) : (
          <p>They didn’t leave one.</p>
        )}
      </div>
    </Card>
  );
};
