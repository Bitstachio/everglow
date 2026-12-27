import type { Warning } from "@/features/changes/consequences";
import { hasPhotos } from "@/features/events/describe-event";
import {
  canJoinRestored,
  isEmpty,
  restorationLossOf,
  reviewEndLossOf,
  suspensionLossOf,
} from "@/features/events/empty-event";
import { formatEventDay } from "@/features/events/event-day";
import { restoredGalleryOf } from "@/features/events/restored-gallery";
import type { DecidableEvent, EventDetail, EventLoss } from "@/lib/api/events";
import { confirmWord } from "@/lib/confirm-word";
import { countPhotos, formatCount } from "@/lib/format-count";

/** What a dialog says will happen, a paragraph each, and the word it asks for when that can't be undone. */
export type EventChange = { warnings?: Warning[]; consequences: string[]; finalWord: string | null };

const peopleIn = ({ usage: { members } }: EventDetail) => {
  if (members === 0) return "everyone in it";
  return members === 1 ? "the only person in it" : `the ${formatCount(members)} people in it`;
};

/** The word only for what is lost for good. */
const wordFor = (event: EventDetail, warnings: Warning[], action: string) =>
  warnings.some(({ tone }) => tone === "red") ? confirmWord(event.title, action) : null;

/** The API counts what this decision causes. When the event itself goes too, that warning has the number. */
const photoLossesOf = ({ photos, event }: EventLoss, action: string): Warning[] =>
  photos === 0 || event
    ? []
    : [
        {
          tone: "red",
          title: "Photos Are Deleted",
          text: `${action} ends what still keeps ${countPhotos(photos)}. ${
            photos === 1 ? "It is" : "They are"
          } deleted for good within an hour.`,
        },
      ];

/** What the suspension itself does to the photos, and what a restore can give back. */
const keepingOf = (event: EventDetail): string[] => {
  const { galleryClosesAt, galleryState, timezone, underReviewAt } = event;
  if (!galleryClosesAt) return [];

  if (galleryState === "CLOSED") {
    return hasPhotos(event)
      ? [
          `Its gallery has closed. The suspension ${
            underReviewAt ? "and the review both keep" : "keeps"
          } the photos it still has. Restoring the event doesn’t open the gallery again: ${
            underReviewAt
              ? "once the review is over too, they are deleted within an hour"
              : "they are deleted within an hour then"
          }, except those an open report needs.`,
        ]
      : [];
  }

  const closing = `Its gallery still closes on ${formatEventDay(galleryClosesAt, timezone)}`;
  return [
    underReviewAt
      ? `${closing}, but the suspension and the review both keep its photos. If only the review ends, the suspension still keeps them.`
      : `${closing}, but its photos are kept for as long as it is suspended.`,
    `Restoring it gives the gallery back the days it lost, rounded up to whole days. If it closed meanwhile, it opens again.`,
  ];
};

/** Which of its reports a change to an event leaves open, because each needs its own decision. */
export const LEFT_OPEN =
  "except those for child safety or an intimate image. If a moderator organizes the event or used to, they all stay open.";
const EVENT_REPORTS_UPHELD = `Open reports about the event itself close as upheld, ${LEFT_OPEN}`;
const EVENT_REPORTS_DISMISSED = `Open reports about the event itself close as dismissed, ${LEFT_OPEN}`;
/** Without the review, nothing would keep the event's photos for that report once the gallery closes. */
const reviewAfterRestoration = ({ underReviewAt }: EventDetail) =>
  underReviewAt
    ? [
        "Its review ends too, unless a report about the event stays open. Then nobody can join or add photos until the review is over.",
      ]
    : [];
const REPORTS_STAY = "Its reports stay as they are. Decide each one separately.";

const emptySuspensionOf = (event: DecidableEvent): EventChange => {
  const warnings = [...photoLossesOf(event.lossIfSuspended, "Suspending the event"), suspensionLossOf(event)];
  return {
    warnings,
    consequences: [
      "Nobody can join it or add to it.",
      EVENT_REPORTS_UPHELD,
      "Nobody is notified. You can restore the event here until it is deleted, but that alone doesn’t keep it.",
    ],
    finalWord: wordFor(event, warnings, "Suspend Event"),
  };
};

const joinedSuspensionOf = (event: EventDetail): EventChange => ({
  consequences: [
    `Its photos, cover and description are hidden from ${peopleIn(event)}, and nobody can join or add to it. They still see its title, marked as suspended.`,
    EVENT_REPORTS_UPHELD,
    ...keepingOf(event),
    "Nobody is notified. You can restore the event here.",
  ],
  finalWord: null,
});

export const suspensionOf = (event: DecidableEvent): EventChange =>
  isEmpty(event) ? emptySuspensionOf(event) : joinedSuspensionOf(event);

const galleryAfterRestorationOf = (event: EventDetail, now: number): string[] => {
  const { galleryClosesAt, deactivatedAt, timezone } = event;
  const restored = restoredGalleryOf(event, now);
  const day = (at: string) => formatEventDay(at, timezone);

  if (restored.state === "STAYS_CLOSED") {
    return [
      `Its gallery closed on ${day(restored.closedAt)}, ${
        deactivatedAt ? "because an organizer ended it early" : "before the suspension"
      }. It stays closed and gets no days back.`,
    ];
  }
  if (restored.state !== "CLOSES") return [];
  if (!restored.getsDaysBack || !galleryClosesAt) {
    return [`Its gallery closes on ${day(restored.closesAt)}, as planned.`];
  }
  return [
    `Its gallery gets back the days it lost, rounded up to whole days. Restored now, it ${
      restored.opensAgain ? "opens again and " : ""
    }closes on ${day(restored.closesAt)} instead of ${day(galleryClosesAt)}.`,
  ];
};

const returnOf = (event: EventDetail, now: number) => {
  const showsPhotos = event.galleryState !== "CLOSED" || (hasPhotos(event) && canJoinRestored(event, now));
  if (showsPhotos) return `Its photos, cover and description are back for ${peopleIn(event)}.`;
  return `Its cover and description are back for ${peopleIn(event)}. ${
    hasPhotos(event) ? "Its photos aren’t." : "It has no photos any more."
  }`;
};

const CLOSED_TO_ALL = "Its gallery has closed, so nobody can join it.";
const OPEN_TO_ALL = "People can join it again while its gallery is open.";

const emptyRestorationOf = (event: DecidableEvent, now: number): EventChange => {
  // An open report can keep the event, but only the photos it is about.
  const warnings = [...photoLossesOf(event.lossIfRestored, "Restoring the event"), restorationLossOf(event, now)];
  return {
    warnings,
    consequences: [
      canJoinRestored(event, now) ? OPEN_TO_ALL : CLOSED_TO_ALL,
      ...reviewAfterRestoration(event),
      EVENT_REPORTS_DISMISSED,
      "Nobody is told that it is back.",
    ],
    finalWord: wordFor(event, warnings, "Restore Event"),
  };
};

const joinedRestorationOf = (event: DecidableEvent, now: number): EventChange => {
  const losses = photoLossesOf(event.lossIfRestored, "Restoring the event");
  const isRunnable = event.organizers.some(({ suspendedAt, deletionStartedAt }) => !suspendedAt && !deletionStartedAt);

  return {
    warnings: [
      ...losses,
      ...(isRunnable
        ? []
        : [
            {
              title: "No Organizer",
              text: "Nobody can run this event: it has no organizer whose account works. Lift an organizer’s suspension first if you can.",
            },
          ]),
    ],
    consequences: [
      returnOf(event, now),
      ...galleryAfterRestorationOf(event, now),
      ...reviewAfterRestoration(event),
      EVENT_REPORTS_DISMISSED,
      "Nobody is told that it is back. You can suspend the event again.",
    ],
    finalWord: wordFor(event, losses, "Restore Event"),
  };
};

export const restorationOf = (event: DecidableEvent, now: number): EventChange =>
  isEmpty(event) ? emptyRestorationOf(event, now) : joinedRestorationOf(event, now);

const emptyReviewEndOf = (event: DecidableEvent): EventChange => {
  const warnings = [...photoLossesOf(event.lossIfReviewEnds, "Ending the review"), reviewEndLossOf(event)];
  return {
    warnings,
    consequences: [
      event.galleryState === "CLOSED" ? CLOSED_TO_ALL : OPEN_TO_ALL,
      REPORTS_STAY,
      "Nobody is notified. You can’t start a review again from here.",
    ],
    finalWord: wordFor(event, warnings, "End Review"),
  };
};

const joinedReviewEndOf = (event: DecidableEvent): EventChange => {
  const warnings = photoLossesOf(event.lossIfReviewEnds, "Ending the review");
  return {
    warnings,
    consequences: [
      event.galleryState === "CLOSED"
        ? "Its gallery has closed, so people still can’t join it or add photos."
        : `People can join it again, and ${peopleIn(event)} can add photos while its gallery is open.`,
      REPORTS_STAY,
      "Nobody is notified. You can’t start a review again from here, but you can suspend the event.",
    ],
    finalWord: wordFor(event, warnings, "End Review"),
  };
};

export const reviewEndOf = (event: DecidableEvent): EventChange =>
  isEmpty(event) ? emptyReviewEndOf(event) : joinedReviewEndOf(event);

export const titleEditOf = (event: EventDetail): EventChange => ({
  consequences: [
    `The new title shows for ${peopleIn(event)}. Nobody is notified.`,
    "The old title isn’t kept in the event or the audit log. Copy it first if you may want it back.",
  ],
  finalWord: null,
});

export const coverRemovalOf = (event: EventDetail): EventChange => ({
  warnings:
    event.openReports.platform > 0
      ? [
          {
            title: "Check Its Reports",
            text: "If this cover was reported as an intimate image, decide that report instead. That also removes the same picture from other events.",
          },
        ]
      : [],
  consequences: [
    `The cover is deleted for ${peopleIn(event)}.`,
    "A copy is kept as evidence only when the cover was reported. Open reports stay open.",
    "Nobody is notified. An organizer can add a new cover.",
  ],
  finalWord: confirmWord(event.title, "Remove Cover"),
});
