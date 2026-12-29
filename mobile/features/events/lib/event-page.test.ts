import { buildEvent, buildParticipant, buildPhoto } from "../testing/fixtures";
import {
  bandStock,
  bandTime,
  durationUntil,
  organizerName,
  isEventLastDay,
  memberRole,
  eventStage,
  galleryPhotos,
  pickFirstShotNote,
  sameNumbersTotal,
  storagePair,
  lastDayIfEnded,
} from "./event-page";

const NOW = new Date("2026-10-10T12:00:00.000Z");

describe("memberRole", () => {
  it.each([
    ["ORGANIZER", "organizer"],
    ["PARTICIPANT", "participant"],
    ["VIEWER", "viewer"],
  ] as const)("goes by the event's own access level, whoever created it: %s", (accessLevel, role) => {
    expect(memberRole(buildEvent({ creatorId: "user-1", accessLevel }))).toBe(role);
  });
});

describe("eventStage", () => {
  it.each([
    [{ status: "ACTIVE", galleryState: "UPCOMING" }, 0, "upcoming"],
    [{ status: "ACTIVE", galleryState: "OPEN" }, 0, "empty"],
    [{ status: "ACTIVE", galleryState: "OPEN" }, 3, "open"],
    [{ status: "ACTIVE", galleryState: "CLOSED" }, 0, "closed"],
    [{ status: "UNDER_REVIEW", galleryState: "OPEN" }, 3, "underReview"],
    [{ status: "UNDER_REVIEW", galleryState: "CLOSED" }, 0, "closed"],
    [{ status: "SUSPENDED", galleryState: "OPEN" }, 0, "suspended"],
    [{ status: "SUSPENDED", galleryState: "CLOSED" }, 0, "suspended"],
  ] as const)("%o with %i frames is %s", (event, frames, stage) => {
    expect(eventStage(event, frames)).toBe(stage);
  });
});

describe("durationUntil", () => {
  it("counts whole days, rounding up, past a day", () => {
    expect(durationUntil("2026-10-14T13:00:00.000Z", NOW)).toEqual({ kind: "days", days: 5 });
  });

  it("counts hours and minutes inside the last day", () => {
    expect(durationUntil("2026-10-10T17:42:30.000Z", NOW)).toEqual({ kind: "hoursMinutes", hours: 5, minutes: 42 });
  });

  it("never goes below zero", () => {
    expect(durationUntil("2026-10-09T12:00:00.000Z", NOW)).toEqual({ kind: "hoursMinutes", hours: 0, minutes: 0 });
  });
});

describe("bandTime and isRollLastDay", () => {
  it("says when an upcoming roll opens", () => {
    const event = buildEvent({ galleryState: "UPCOMING", galleryOpensAt: "2026-10-14T12:00:00.000Z" });
    expect(bandTime(event, NOW)).toEqual({ kind: "opensIn", duration: { kind: "days", days: 4 } });
  });

  it("says how long an open roll has left, and circles its last day", () => {
    const event = buildEvent({ galleryClosesAt: "2026-10-10T17:42:00.000Z" });
    expect(bandTime(event, NOW)).toEqual({ kind: "left", duration: { kind: "hoursMinutes", hours: 5, minutes: 42 } });
    expect(isEventLastDay(event, NOW)).toBe(true);
    expect(isEventLastDay(buildEvent({ galleryClosesAt: "2026-10-12T12:00:00.000Z" }), NOW)).toBe(false);
  });

  it("puts the hold before the time", () => {
    expect(bandTime(buildEvent({ status: "UNDER_REVIEW" }), NOW)).toEqual({ kind: "onHold" });
    expect(bandTime(buildEvent({ status: "SUSPENDED" }), NOW)).toEqual({ kind: "suspended" });
    expect(
      isEventLastDay(buildEvent({ status: "UNDER_REVIEW", galleryClosesAt: "2026-10-10T13:00:00.000Z" }), NOW),
    ).toBe(false);
  });

  it("shows no countdown on a roll that never closes", () => {
    expect(bandTime(buildEvent({ galleryClosesAt: null }), NOW)).toEqual({ kind: "open" });
  });
});

describe("bandStock", () => {
  it("shows storage on open and upcoming for every role; only suspended hides it", () => {
    for (const stage of ["upcoming", "empty", "open", "closed", "underReview"] as const) {
      expect(bandStock(stage)).toEqual({ kind: "storage" });
    }
    expect(bandStock("suspended")).toEqual({ kind: "hidden" });
  });
});

describe("storagePair", () => {
  const GB = 1024 ** 3;

  it("drops the shared unit from the used side", () => {
    expect(storagePair(1.2 * GB, 3 * GB)).toEqual({ used: "1.2", limit: "3 GB" });
  });

  it("prints an empty roll as a bare 0", () => {
    expect(storagePair(0, 3 * GB)).toEqual({ used: "0", limit: "3 GB" });
  });

  it("keeps the unit when they differ", () => {
    expect(storagePair(300 * 1024 ** 2, 3 * GB)).toEqual({ used: "300 MB", limit: "3 GB" });
  });

  it("rounds the used side down, so a roll with room left never reads as full", () => {
    expect(storagePair(3 * GB - 6 * 1024 ** 2, 3 * GB)).toEqual({ used: "2.9", limit: "3 GB" });
    expect(storagePair(3 * GB, 3 * GB)).toEqual({ used: "3", limit: "3 GB" });
  });
});

describe("galleryPhotos", () => {
  const participants = [
    buildParticipant({ userId: "user-1", name: "Ada Lovelace" }),
    buildParticipant({ userId: "maya", name: "Maya Chen", accessLevel: "PARTICIPANT", avatarUrl: "https://img/maya" }),
  ];
  const photos = [
    buildPhoto({ id: "c", addedById: "maya", createdAt: "2026-10-10T11:00:00.000Z" }),
    buildPhoto({ id: "b", addedById: "user-1", createdAt: "2026-10-10T10:00:00.000Z" }),
    buildPhoto({ id: "a", addedById: null, createdAt: "2026-10-09T10:00:00.000Z" }),
  ];

  it("numbers newest-first frames by their place on the roll and signs them", () => {
    const frames = galleryPhotos(photos, participants, "user-1", null, "You");
    expect(frames.map((frame) => [frame.number, frame.by])).toEqual([
      [3, "Maya"],
      [2, "You"],
      [1, null],
    ]);
    expect(frames.every((frame) => !frame.isNew)).toBe(true);
    expect(frames.map((frame) => frame.uploader?.avatarUrl ?? null)).toEqual(["https://img/maya", null, null]);
  });

  it("counts numbers down from all the photos there are, so an older page loading changes none", () => {
    const numbers = (loaded: typeof photos) =>
      galleryPhotos(loaded, participants, "user-1", null, "You", 100).map((frame) => frame.number);
    expect(numbers(photos.slice(0, 2))).toEqual([100, 99]);
    expect(numbers(photos)).toEqual([100, 99, 98]);
  });

  it("keeps the numbers on screen while a reload's photos and count arrive apart", () => {
    const before = { photos: photos.slice(1), total: 80 };
    expect(sameNumbersTotal(before, photos)).toBe(81);
    expect(sameNumbersTotal(before, photos.slice(1))).toBe(80);
    expect(sameNumbersTotal(before, photos.slice(2))).toBe(79);
    // One from between two others goes: the older keeps its number, so the total drops.
    const three = { photos, total: 80 };
    expect(photos).toHaveLength(3);
    expect(sameNumbersTotal(three, [photos[0]!, photos[2]!])).toBe(79);
    expect(sameNumbersTotal(before, [buildPhoto({ id: "another" })])).toBeNull();
    // Never below 1, when the count was behind what has loaded since.
    expect(sameNumbersTotal({ photos: photos.slice(0, 1), total: 1 }, photos)).toBeNull();
  });

  it("does not attribute a departed or deleted uploader to another participant", () => {
    const frames = galleryPhotos(
      [buildPhoto({ addedById: "departed" }), buildPhoto({ addedById: null })],
      participants,
      "user-1",
      null,
      "You",
    );
    expect(frames.map((frame) => [frame.by, frame.uploader])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("can't say yet whose the others are without a list of people", () => {
    const from = [...photos, buildPhoto({ id: "d", addedById: "departed" })];
    const pending = (people: typeof participants | null) =>
      galleryPhotos(from, people, "user-1", null, "You").map((frame) => frame.namePending);
    // Maya's, the caller's own, a deleted account's, and one of someone who left.
    expect(pending(null)).toEqual([true, false, false, true]);
    expect(pending(participants)).toEqual([false, false, false, false]);
  });

  it("marks only a frame whose uploader is gone from the row as from a deleted account", () => {
    const frames = galleryPhotos(
      [buildPhoto({ addedById: "departed" }), buildPhoto({ addedById: null }), buildPhoto({ addedById: "maya" })],
      participants,
      "user-1",
      null,
      "You",
    );
    expect(frames.map((frame) => frame.deleted)).toEqual([false, true, false]);
  });

  it("ticks other people's frames added since the last visit", () => {
    const frames = galleryPhotos(photos, participants, "user-1", "2026-10-09T12:00:00.000Z", "You");
    expect(frames.map((frame) => frame.isNew)).toEqual([true, false, false]);
  });
});

describe("organizerName", () => {
  it("names the creator, or the first organizer once they've gone", () => {
    const participants = [
      buildParticipant({ userId: "maya", name: "Maya Chen", accessLevel: "ORGANIZER" }),
      buildParticipant({ userId: "sam", name: "Sam Rivera", accessLevel: "ORGANIZER" }),
    ];
    expect(organizerName(buildEvent({ creatorId: "sam" }), participants)).toBe("Sam");
    expect(organizerName(buildEvent({ creatorId: null }), participants)).toBe("Maya");
    expect(organizerName(buildEvent({ creatorId: null }), [])).toBeNull();
  });
});

describe("pickFirstShotNote", () => {
  const notes = [
    "first shot’s yours",
    "someone gotta start",
    "first photo’s waiting",
    "yours to start",
    "let’s kick it off",
    "let’s break the ice",
  ] as const;

  it("returns undefined when there are no notes", () => {
    expect(pickFirstShotNote([], "event-1")).toBeUndefined();
  });

  it("picks one note and keeps it for the same event id", () => {
    expect(notes).toContain(pickFirstShotNote(notes, "event-1"));
    expect(pickFirstShotNote(notes, "event-1")).toBe(pickFirstShotNote(notes, "event-1"));
  });

  it("can pick different notes for different events", () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => pickFirstShotNote(notes, `event-${i}`)));
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("lastDayIfEnded", () => {
  const event = (galleryClosesAt: string | null) => ({ timezone: "America/Vancouver", galleryClosesAt });
  // Already 4 July in UTC, still 3 July at the event.
  const now = new Date("2026-07-04T05:30:00.000Z");

  test("is tomorrow on the event's clock", () => {
    expect(lastDayIfEnded(event("2026-07-15T06:59:59.999Z"), now)).toEqual(new Date(2026, 6, 4));
    expect(lastDayIfEnded(event(null), now)).toEqual(new Date(2026, 6, 4));
  });

  test("is the event's own last day when that is today", () => {
    expect(lastDayIfEnded(event("2026-07-04T06:59:59.999Z"), now)).toEqual(new Date(2026, 6, 3));
  });
});
