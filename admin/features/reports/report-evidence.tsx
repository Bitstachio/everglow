import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { EvidenceViewer } from "@/features/reports/evidence-viewer";
import { isHeld } from "@/features/reports/holds";
import type { Report } from "@/lib/api/reports";

/**
 * Whether the API lets someone look at all, so that the button is there only when it can work. Whether there is a
 * picture shows only on asking: the API says nothing about a cover beforehand.
 */
export const canViewEvidence = (report: Pick<Report, "status" | "holdUntil">, now: number) =>
  report.status === "OPEN" || isHeld(report, now);

/** While it can still be overlooked: before the decision, and after the reported one was removed. */
const isAnotherCoverNews = ({ status, closedReason, eventHasAnotherCover }: Report) =>
  eventHasAnotherCover === true && (status === "OPEN" || closedReason === "PHOTO_REMOVED");

export const ReportEvidence = ({ report, now }: { report: Report; now: number }) => {
  // A report about a member has no picture.
  if (report.targetType === "MEMBER") return null;
  const thing = report.targetType === "EVENT" ? "Cover" : "Photo";

  return (
    <Card title={`Reported ${thing}`}>
      {canViewEvidence(report, now) ? (
        <EvidenceViewer
          reportId={report.id}
          thing={thing}
          isHeic={/^image\/hei[cf]$/.test(report.evidence?.contentType ?? "")}
        />
      ) : (
        <p className="text-pretty text-gray-900">
          This report is closed. Its {thing.toLowerCase()} opens only while a hold is set.
        </p>
      )}
      {report.eventId && isAnotherCoverNews(report) && (
        <Note
          tone="amber"
          title="Another Cover"
          action={<PageLink href={`/events/${report.eventId}`}>View Event</PageLink>}
        >
          The event has a cover now that isn’t the reported one. If it has to go too, remove it on the event’s page.
        </Note>
      )}
    </Card>
  );
};
