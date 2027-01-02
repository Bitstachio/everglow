import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { ImageViewer } from "@/features/images/image-viewer";
import { isHeld } from "@/features/reports/holds";
import { keepsPicture } from "@/features/reports/reported-picture";
import type { Report } from "@/lib/api/reports";

/**
 * Whether the API lets someone look at all, so that the button is there only when it can work. Whether there is a
 * picture shows only on asking: the API says nothing about a cover beforehand.
 */
export const canViewEvidence = (report: Pick<Report, "status" | "holdUntil">, now: number) =>
  report.status === "OPEN" || isHeld(report, now);

/** While it can still be overlooked: before the decision, and after the reported one was removed. */
const isNews = ({ status, closedReason }: Report) => status === "OPEN" || closedReason === "PHOTO_REMOVED";

const things = { PHOTO: "Photo", EVENT: "Cover", MEMBER: "Picture" } as const;

export const ReportEvidence = ({ report, now }: { report: Report; now: number }) => {
  // Not every member has a picture, and older reports kept none.
  if (report.targetType === "MEMBER" && !keepsPicture(report)) return null;
  const thing = things[report.targetType];

  return (
    <Card title={`Reported ${thing}`}>
      {canViewEvidence(report, now) ? (
        <ImageViewer
          address={`/reports/${report.id}/evidence`}
          returnTo={`/reports/${report.id}`}
          name={`Reported ${thing}`}
          thing={thing}
          isHeic={/^image\/hei[cf]$/.test(report.evidence?.contentType ?? "")}
        />
      ) : (
        <p className="text-pretty text-gray-900">
          This report is closed. Its {thing.toLowerCase()} opens only while a hold is set.
        </p>
      )}
      {report.eventId && report.eventHasAnotherCover && isNews(report) && (
        <Note
          tone="amber"
          title="Another Cover"
          action={<PageLink href={`/events/${report.eventId}`}>View Event</PageLink>}
        >
          The event has a cover now that isn’t the reported one. If it has to go too, remove it on the event’s page.
        </Note>
      )}
      {report.memberHasAnotherPicture && isNews(report) && (
        <Note
          tone="amber"
          title="Another Picture"
          action={
            report.reportedUserId && <PageLink href={`/accounts/${report.reportedUserId}`}>View Account</PageLink>
          }
        >
          They have a profile picture now that isn’t the reported one. If it has to go too, remove it on the account’s
          page.
        </Note>
      )}
    </Card>
  );
};
