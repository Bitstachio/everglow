import type { Warning } from "@/features/changes/consequences";
import { restoredGalleryOf } from "@/features/events/restored-gallery";
import type { DecidableEvent, EventDetail, EventLoss } from "@/lib/api/events";
import { countPhotos } from "@/lib/format-count";

/** For a decision that closes reports on a page that doesn't know whether anybody is still in the event. */
export const EMPTY_EVENT_GOES =
  "An event that nobody is in any more is deleted within a day, if only the reports this closes kept it.";

/**
 * An event that everyone has left, as when its only organizer deletes their account while a report is open. Everglow's
 * daily job deletes it once no review and no open report keeps it. A suspension doesn't.
 */
export const isEmpty = ({ usage }: EventDetail) => usage.members === 0;

export const hasOpenReports = ({ openReports: { organizers, platform } }: EventDetail) => organizers + platform > 0;

const allOf = ({ usage }: EventDetail) => (usage.storageBytes === "0" ? "the event" : "the event with all its photos");

const goneOf = ({ photos }: EventLoss) => (photos > 0 ? `the event with its ${countPhotos(photos)}` : "the event");

const lossOf = (text: string): Warning => ({ tone: "red", title: "The Event Is Deleted", text });

/** For the schedule. */
export const deletionOf = (event: EventDetail) =>
  `Nobody is in it any more. A daily job deletes ${allOf(event)} once no review and no open report keeps it.`;

export const suspensionLossOf = (event: DecidableEvent): Warning =>
  event.lossIfSuspended.event
    ? lossOf(
        `Nobody is in it any more, and only open reports about the event keep it. Suspending it closes them, and a daily job then deletes ${goneOf(event.lossIfSuspended)}.`,
      )
    : {
        title: "Nobody Is in It",
        text: `A suspension doesn’t keep it. Once no review and no open report does, a daily job deletes ${allOf(event)}.`,
      };

/** Whether people can join it once it is restored. */
export const canJoinRestored = (event: EventDetail, now: number) =>
  event.galleryState !== "CLOSED" || restoredGalleryOf(event, now).state === "CLOSES";

const ifNobodyJoins = (canJoin: boolean) => (canJoin ? ", if nobody has joined by then" : "");

const waitsForReports = (event: EventDetail, unlessJoined: string): Warning => ({
  title: "Nobody Is in It",
  text: `Open reports still keep it. Once the last one closes, a daily job deletes ${allOf(event)}${unlessJoined}.`,
});

/** What becomes of it after a restore. The API counts what the restore causes. The rest stays, or goes anyway. */
export const restorationLossOf = (event: DecidableEvent, now: number): Warning => {
  const unlessJoined = ifNobodyJoins(canJoinRestored(event, now));
  if (event.lossIfRestored.event) {
    return lossOf(
      `Nobody is in it any more. Restoring it ends what still keeps it, and a daily job then deletes ${goneOf(event.lossIfRestored)}${unlessJoined}.`,
    );
  }
  if (hasOpenReports(event)) return waitsForReports(event, unlessJoined);
  // Not "nothing keeps it": the open reports here leave out those about the person looking.
  return {
    title: "Nobody Is in It",
    text: `A daily job deletes ${allOf(event)} once no open report keeps it, whether you restore it or not${unlessJoined}.`,
  };
};

export const reviewEndLossOf = (event: DecidableEvent): Warning => {
  const unlessJoined = ifNobodyJoins(event.galleryState !== "CLOSED");
  if (!event.lossIfReviewEnds.event) return waitsForReports(event, unlessJoined);
  return lossOf(
    `Nobody is in it any more, and only the review keeps it. Without it a daily job deletes ${goneOf(event.lossIfReviewEnds)}${unlessJoined}.`,
  );
};
