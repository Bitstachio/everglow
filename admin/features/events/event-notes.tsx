import { PageLink } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { DateTime } from "@/components/ui/time";
import { IF_NONE_CAN } from "@/features/changes/refusals";
import { type EventDetail, isDecidable } from "@/lib/api/events";
import { formatCount } from "@/lib/format-count";

const waitingFor = ({ platform, organizers }: EventDetail["openReports"]) =>
  [
    platform > 0 && `${formatCount(platform)} for moderators`,
    organizers > 0 && `${formatCount(organizers)} for ${platform > 0 ? "its" : "the event’s"} organizers`,
  ]
    .filter(Boolean)
    .join(", ");

/** What is going on with the event right now, before anything else about it. */
export const EventNotes = ({ event }: { event: EventDetail }) => {
  const { id, suspendedAt, underReviewAt, openReports } = event;
  const { platform, organizers } = openReports;

  return (
    <>
      {/* Everglow doesn't say which of these it is, so this lists them all, as the refusal of an action does. */}
      {!isDecidable(event) && (
        <Note tone="amber" title="Another Moderator Decides">
          You can’t change this event, because it is your own case: you organize it or used to, you filed one of its
          open reports, or a report about you in it wasn’t dismissed. Another moderator has to decide. {IF_NONE_CAN}
        </Note>
      )}
      {suspendedAt && (
        <Note tone="red" title="Suspended">
          Since <DateTime at={suspendedAt} />. Its photos, cover and description are hidden from everyone, and nobody
          can join or add to it.
        </Note>
      )}
      {underReviewAt && (
        <Note tone="amber" title="Under Review">
          Since <DateTime at={underReviewAt} />. Nobody can join or add photos until a moderator ends the review, or
          dismisses the last open report about the event.
        </Note>
      )}
      {platform + organizers > 0 && (
        <Note
          tone={platform > 0 ? "red" : "amber"}
          title={platform + organizers === 1 ? "Open Report" : "Open Reports"}
          action={
            <PageLink href={`/reports?${platform > 0 ? "" : "tab=organizers&"}event=${id}`}>
              {platform + organizers === 1 ? "Review Report" : "Review Reports"}
            </PageLink>
          }
        >
          {waitingFor(openReports)}.
        </Note>
      )}
    </>
  );
};
