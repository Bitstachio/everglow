import { describe, expect, it } from "vitest";
import { scheduleOf } from "@/features/events/describe-event";
import type { DecidableEvent } from "@/lib/api/events";
import { sampleOpenEvent } from "@/testing/sample-event";

const now = Date.parse("2026-12-21T12:00:00.000Z");
const titles = (changes: Partial<DecidableEvent>) =>
  scheduleOf(sampleOpenEvent(changes), now).map(({ title }) => title);

describe("scheduleOf", () => {
  it("speaks of what is to come and what is over", () => {
    expect(titles({ galleryState: "UPCOMING" })).toEqual(["Created", "Gallery opens", "Gallery closes"]);
    expect(titles({ galleryState: "OPEN" })).toEqual(["Created", "Gallery opened", "Gallery closes"]);
    expect(titles({ galleryState: "CLOSED" })).toEqual(["Created", "Gallery opened", "Gallery closed"]);
    expect(titles({ galleryClosesAt: null })).toEqual(["Created", "Gallery opened"]);
  });

  it("knows an event that was closed before it opened", () => {
    const at = "2026-12-11T18:00:00.000Z";
    const event = sampleOpenEvent({ galleryState: "CLOSED", galleryClosesAt: at, deactivatedAt: at });
    expect(scheduleOf(event, now).map(({ title }) => title)).toEqual(["Created", "Gallery closed"]);
    expect(scheduleOf(event, now)[1]?.description).toMatch(/^An organizer closed it early\. .* within an hour/);
  });

  const at = "2026-12-26T05:30:00.000Z";
  const none = { members: 28, storageBytes: "0" };
  it.each<[string, Partial<DecidableEvent>, RegExp]>([
    ["closing soon", {}, /^Photos are removed within an hour/],
    ["closing soon, under review", { underReviewAt: at }, /^The review keeps its photos for as long as it lasts/],
    ["closed, before the hourly job", { galleryState: "CLOSED" }, /^Its photos are deleted within an hour, except/],
    [
      "closed, with photos left",
      { galleryState: "CLOSED", galleryClosedAt: at },
      /^Its photos are deleted within an hour/,
    ],
    [
      "closed, under review",
      { galleryState: "CLOSED", galleryClosedAt: at, underReviewAt: at },
      /^The review keeps its photos\. They are deleted within an hour of it ending/,
    ],
    ["emptied", { galleryState: "CLOSED", galleryClosedAt: at, usage: none }, /^It has no photos any more/],
    [
      "emptied, then under review",
      { galleryState: "CLOSED", galleryClosedAt: at, underReviewAt: at, usage: none },
      /^It has no photos any more/,
    ],
  ])("says what becomes of the photos: %s", (_, changes, text) => {
    expect(scheduleOf(sampleOpenEvent(changes), now).at(-1)?.description).toMatch(text);
  });

  it.each<[string, Partial<DecidableEvent>, string]>([
    ["open", {}, "Photos are removed within an hour. Nobody is in it any more. A daily job deletes the event with"],
    [
      "under review",
      { underReviewAt: at },
      "The review keeps its photos for as long as it lasts. Nobody is in it any more. A daily job deletes the event with",
    ],
    ["suspended", { suspendedAt: at }, "Nobody is in it any more. A daily job deletes the event with"],
  ])("says that an event without members is deleted, not that it stays: %s", (_, changes, text) => {
    const event = sampleOpenEvent({ usage: { members: 0, storageBytes: "2576980378" }, ...changes });
    expect(scheduleOf(event, now).at(-1)?.description).toBe(
      `${text} all its photos once no review and no open report keeps it.`,
    );
  });

  describe("of a suspended event", () => {
    const suspendedAt = "2026-12-20T15:00:00.000Z";
    const later = "2026-12-28T04:59:59.999Z";
    const closed = {
      galleryState: "CLOSED",
      galleryClosesAt: "2026-12-21T04:59:59.999Z",
      galleryClosedAt: at,
    } as const;
    const stays = { ...closed, galleryClosesAtOnceRestored: closed.galleryClosesAt };

    it.each<[string, Partial<DecidableEvent>, string]>([
      [
        "open",
        { galleryClosesAtOnceRestored: later },
        "The suspension keeps its photos for as long as it lasts. Restored now, the gallery closes on Dec 27, 2026.",
      ],
      [
        "not open yet, so it lost nothing",
        { galleryState: "UPCOMING", galleryClosesAtOnceRestored: sampleOpenEvent().galleryClosesAt },
        "The suspension keeps its photos for as long as it lasts.",
      ],
      [
        "closed meanwhile",
        { ...closed, galleryClosesAtOnceRestored: later },
        "The suspension keeps its photos for as long as it lasts. Restored now, the gallery opens again and closes on Dec 27, 2026.",
      ],
      [
        "closed before",
        stays,
        "The suspension keeps its photos for as long as it lasts. Once it is restored they are deleted within an hour, except those an open report needs.",
      ],
      [
        "under review too",
        { ...closed, underReviewAt: at, galleryClosesAtOnceRestored: later },
        "The suspension and the review both keep its photos. If only the review ends, the suspension still keeps them. Restoring the event ends the review too, unless a report about the event stays open. Restored now, the gallery opens again and closes on Dec 27, 2026.",
      ],
      ["with no photos", { ...stays, usage: none }, "It has no photos any more."],
    ])("says who keeps the photos and what a restore does: %s", (_, changes, text) => {
      const event = sampleOpenEvent({ suspendedAt, ...changes });
      expect(scheduleOf(event, now).at(-1)?.description).toBe(text);
    });
  });
});
