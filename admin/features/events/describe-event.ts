import { deletionOf, isEmpty } from "@/features/events/empty-event";
import { formatEventDay } from "@/features/events/event-day";
import { restoredGalleryOf } from "@/features/events/restored-gallery";
import type { EventDetail, EventListItem } from "@/lib/api/events";
import { formatCount } from "@/lib/format-count";

type Limited = Pick<EventListItem, "limits" | "usage">;

/** "28 of 30", or "28" without a limit. */
export const formatMembers = (usage: Limited["usage"], limits: Limited["limits"]) =>
  limits.members === null
    ? formatCount(usage.members)
    : `${formatCount(usage.members)} of ${formatCount(limits.members)}`;

export type Moment = { at: string; title: string; description?: string };

type Photos = "SHOWN" | "KEPT_BY_REVIEW" | "BEING_REMOVED" | "GONE";

/** Whether anything is stored: a closed gallery shows no photos to anyone, so its count says nothing. */
export const hasPhotos = ({ usage }: EventDetail) => usage.storageBytes !== "0";

/**
 * What becomes of the photos of an event that isn't suspended. Everglow's hourly job removes those of a closed gallery,
 * but a review keeps them all until it ends. Don't read `galleryClosedAt` for this: the job sets it during a review too,
 * and leaves the photos.
 */
export const photosOf = (event: EventDetail): Photos => {
  if (event.galleryState !== "CLOSED") return "SHOWN";
  if (!hasPhotos(event)) return "GONE";
  return event.underReviewAt ? "KEPT_BY_REVIEW" : "BEING_REMOVED";
};

const removals: Record<Photos, string> = {
  SHOWN: "Photos are removed within an hour.",
  KEPT_BY_REVIEW:
    "The review keeps its photos. They are deleted within an hour of it ending, except those an open report needs.",
  BEING_REMOVED: "Its photos are deleted within an hour, except those an open report needs.",
  GONE: "It has no photos any more.",
};

/** A suspension keeps the photos as a review does, and only a restore ends it. */
const keptPhotosOf = (event: EventDetail, now: number) => {
  const { galleryState, underReviewAt, timezone } = event;
  const isGone = galleryState === "CLOSED" && !hasPhotos(event);
  const restored = restoredGalleryOf(event, now);

  const kept = underReviewAt
    ? "The suspension and the review both keep its photos. If only the review ends, the suspension still keeps them. Restoring the event ends the review too, unless a report about the event stays open."
    : "The suspension keeps its photos for as long as it lasts.";
  const texts = [isGone ? removals.GONE : kept];
  if (restored.state === "STAYS_CLOSED" && !isGone) {
    texts.push(
      `Once ${underReviewAt ? "both are over" : "it is restored"} they are deleted within an hour, except those an open report needs.`,
    );
  }
  if (restored.state === "CLOSES" && restored.getsDaysBack) {
    const end = formatEventDay(restored.closesAt, timezone);
    texts.push(`Restored now, the gallery ${restored.opensAgain ? "opens again and " : ""}closes on ${end}.`);
  }
  return texts.join(" ");
};

const removalOf = (event: EventDetail, now: number) => {
  // Without anyone in it a suspension keeps nothing.
  if (event.suspendedAt) return isEmpty(event) ? deletionOf(event) : keptPhotosOf(event, now);
  const photos = photosOf(event);
  const removal =
    photos === "SHOWN" && event.underReviewAt
      ? "The review keeps its photos for as long as it lasts."
      : removals[photos];
  if (isEmpty(event)) return `${removal} ${deletionOf(event)}`;
  return photos === "SHOWN" ? `${removal} The event stays.` : removal;
};

/** What has happened to an event and what comes next, in order. */
export const scheduleOf = (event: EventDetail, now: number): Moment[] => {
  const { createdAt, galleryOpensAt, galleryClosesAt, galleryState, galleryWindowDays, deactivatedAt } = event;
  // An event that was closed before its day came never opened.
  const opened = !deactivatedAt || deactivatedAt > galleryOpensAt;

  return [
    {
      at: createdAt,
      title: "Created",
      description: galleryWindowDays ? `With a ${galleryWindowDays}-day gallery.` : "With a gallery that never closes.",
    },
    ...(opened
      ? [{ at: galleryOpensAt, title: galleryState === "UPCOMING" ? "Gallery opens" : "Gallery opened" }]
      : []),
    ...(galleryClosesAt
      ? [
          {
            at: galleryClosesAt,
            title: galleryState === "CLOSED" ? "Gallery closed" : "Gallery closes",
            description: `${deactivatedAt ? "An organizer closed it early. " : ""}${removalOf(event, now)}`,
          },
        ]
      : []),
  ];
};
