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
  shouldShowOpened,
  storagePair,
} from "./event-page";

const NOW = new Date("2026-10-10T12:00:00.000Z");

describe("memberRole", () => {
  it("reads the caller's access level from the roll call", () => {
    const participants = [
      buildParticipant({ userId: "organizer", accessLevel: "ORGANIZER" }),
      buildParticipant({ userId: "participant", accessLevel: "PARTICIPANT" }),
      buildParticipant({ userId: "viewer", accessLevel: "VIEWER" }),
    ];
    const event = buildEvent({ creatorId: "someone-else" });
    expect(memberRole(event, participants, "organizer")).toBe("organizer");
    expect(memberRole(event, participants, "participant")).toBe("participant");
    expect(memberRole(event, participants, "viewer")).toBe("viewer");
  });

  it("treats the creator as organizer until the roll call loads", () => {
    expect(memberRole(buildEvent({ creatorId: "user-1" }), [], "user-1")).toBe("organizer");
  });

  it("goes by the roll call over the creator: a creator demoted to participant is a participant", () => {
    const participants = [buildParticipant({ userId: "user-1", accessLevel: "PARTICIPANT" })];
    expect(memberRole(buildEvent({ creatorId: "user-1" }), participants, "user-1")).toBe("participant");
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
  const GB = 1024 ** 3;
  const roomy = { usedBytes: 1 * GB, limitBytes: 3 * GB };
  const nearlyFull = { usedBytes: 2.8 * GB, limitBytes: 3 * GB };

  it("shows organizers storage on every stage but suspended, which hides it", () => {
    for (const stage of ["upcoming", "empty", "open", "closed", "underReview"] as const) {
      expect(bandStock(stage, "organizer", roomy)).toEqual({ kind: "storage" });
    }
    expect(bandStock("suspended", "organizer", roomy)).toEqual({ kind: "hidden" });
  });

  it("shows participants storage only once the event is nearly full", () => {
    expect(bandStock("open", "participant", roomy)).toEqual({ kind: "none" });
    expect(bandStock("open", "participant", nearlyFull)).toEqual({ kind: "storage" });
    expect(bandStock("open", "participant", { usedBytes: 2.7 * GB, limitBytes: 3 * GB })).toEqual({
      kind: "storage",
    });
    expect(bandStock("open", "participant", { usedBytes: 2.6 * GB, limitBytes: 3 * GB })).toEqual({ kind: "none" });
  });

  it("never shows participants storage without a limit, or on a suspended event", () => {
    expect(bandStock("open", "participant", { usedBytes: 9 * GB, limitBytes: null })).toEqual({ kind: "none" });
    expect(bandStock("suspended", "participant", nearlyFull)).toEqual({ kind: "none" });
  });

  it("never shows viewers storage, even when full", () => {
    expect(bandStock("open", "viewer", { usedBytes: 3 * GB, limitBytes: 3 * GB })).toEqual({ kind: "none" });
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

describe("shouldShowOpened", () => {
  const event = buildEvent({ galleryState: "OPEN", galleryOpensAt: "2026-10-10T10:00:00.000Z" });

  it("shows to someone who last looked before it opened", () => {
    expect(shouldShowOpened(event, "2026-10-09T10:00:00.000Z")).toBe(true);
  });

  it("doesn't show again, or to someone who never looked", () => {
    expect(shouldShowOpened(event, "2026-10-10T11:00:00.000Z")).toBe(false);
    expect(shouldShowOpened(event, null)).toBe(false);
  });

  it("doesn't show on a held roll", () => {
    expect(shouldShowOpened({ ...event, status: "UNDER_REVIEW" }, "2026-10-09T10:00:00.000Z")).toBe(false);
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
