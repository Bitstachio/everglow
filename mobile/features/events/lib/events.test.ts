import { buildEvent } from "../testing/fixtures";
import { clockSays, groupEvents, isLastDay, eventPhotoCount, eventTime, OPEN_ANSWER_MS, readsTheSame } from "./events";

const NOW = new Date("2026-10-16T12:00:00.000Z");

describe("groupEvents", () => {
  it("splits rolls by gallery state", () => {
    const open = buildEvent({ id: "o", galleryState: "OPEN" });
    const upcoming = buildEvent({ id: "u", galleryState: "UPCOMING" });
    const closed = buildEvent({ id: "c", galleryState: "CLOSED" });

    const { live, upcoming: up, closed: done } = groupEvents([closed, open, upcoming]);

    expect(live.map((event) => event.id)).toEqual(["o"]);
    expect(up.map((event) => event.id)).toEqual(["u"]);
    expect(done.map((event) => event.id)).toEqual(["c"]);
  });

  it("orders live rolls by the one closing soonest, never-closing last", () => {
    const soon = buildEvent({ id: "soon", galleryState: "OPEN", galleryClosesAt: "2026-10-16T17:00:00.000Z" });
    const later = buildEvent({ id: "later", galleryState: "OPEN", galleryClosesAt: "2026-11-01T00:00:00.000Z" });
    const never = buildEvent({ id: "never", galleryState: "OPEN", galleryClosesAt: null });

    expect(groupEvents([never, later, soon]).live.map((event) => event.id)).toEqual(["soon", "later", "never"]);
  });

  it("orders upcoming rolls by the one opening soonest", () => {
    const first = buildEvent({ id: "first", galleryState: "UPCOMING", galleryOpensAt: "2026-10-18T21:00:00.000Z" });
    const second = buildEvent({ id: "second", galleryState: "UPCOMING", galleryOpensAt: "2026-10-25T21:00:00.000Z" });

    expect(groupEvents([second, first]).upcoming.map((event) => event.id)).toEqual(["first", "second"]);
  });

  it("orders closed rolls most recently closed first, by when their photos went", () => {
    const old = buildEvent({ id: "old", galleryState: "CLOSED", galleryClosesAt: "2026-08-02T00:00:00.000Z" });
    const recent = buildEvent({ id: "recent", galleryState: "CLOSED", galleryClosesAt: "2026-09-21T00:00:00.000Z" });
    const cut = buildEvent({
      id: "cut",
      galleryState: "CLOSED",
      galleryClosesAt: "2026-10-02T00:00:00.000Z",
      deactivatedAt: "2026-10-01T00:00:00.000Z",
    });

    expect(groupEvents([old, recent, cut]).closed.map((event) => event.id)).toEqual(["cut", "recent", "old"]);
  });
});

describe("eventTime", () => {
  it("counts down an open roll closing within a day", () => {
    const event = buildEvent({ galleryState: "OPEN", galleryClosesAt: "2026-10-16T17:42:00.000Z" });
    expect(eventTime(event, NOW)).toEqual({ kind: "closingSoon", hours: 5, minutes: 42 });
  });

  it("shows the close date for an open roll with more than a day left", () => {
    const event = buildEvent({ galleryState: "OPEN", galleryClosesAt: "2026-11-21T00:00:00.000Z" });
    expect(eventTime(event, NOW)).toEqual({ kind: "closesOn", iso: "2026-11-21T00:00:00.000Z" });
  });

  it("marks a roll that never closes as open", () => {
    const event = buildEvent({ galleryState: "OPEN", galleryClosesAt: null });
    expect(eventTime(event, NOW)).toEqual({ kind: "open" });
  });

  it("shows when an upcoming roll opens", () => {
    const event = buildEvent({ galleryState: "UPCOMING", galleryOpensAt: "2026-10-18T21:00:00.000Z" });
    expect(eventTime(event, NOW)).toEqual({ kind: "opensOn", day: event.date });
  });

  it("dates a closed roll by when its photos went, not by when an organizer ended it", () => {
    const event = buildEvent({
      galleryState: "CLOSED",
      galleryClosesAt: "2026-09-22T03:59:59.999Z",
      deactivatedAt: "2026-09-21T00:00:00.000Z",
    });
    expect(eventTime(event, NOW)).toEqual({ kind: "closedOn", iso: "2026-09-22T03:59:59.999Z" });
  });

  it("reads as closed once the window has passed since the list loaded", () => {
    const event = buildEvent({ galleryState: "OPEN", galleryClosesAt: "2026-10-16T11:59:00.000Z" });
    expect(eventTime(event, NOW)).toEqual({ kind: "closedOn", iso: "2026-10-16T11:59:00.000Z" });
    expect(isLastDay(event, NOW)).toBe(false);
  });
});

describe("clockSays", () => {
  const CLOSES = NOW.getTime() - 60_000;
  const event = buildEvent({ galleryState: "OPEN", galleryClosesAt: new Date(CLOSES).toISOString() });
  const says = (answeredAt: number, now = NOW.getTime(), overrides: Parameters<typeof buildEvent>[0] = {}) =>
    clockSays({ ...event, ...overrides }, answeredAt, now);

  it("closes an event once its closing time has passed, unless the API has called it open since", () => {
    expect(says(CLOSES - 1, CLOSES - 1)).toBe("agrees");
    expect(says(CLOSES - 1, CLOSES)).toBe("closed");
    expect(says(CLOSES)).toBe("unsure");
  });

  it("counts that answer for a while only, so photos don't stay on a phone that has gone offline since", () => {
    expect(says(CLOSES, CLOSES + OPEN_ANSWER_MS - 1)).toBe("unsure");
    expect(says(CLOSES, CLOSES + OPEN_ANSWER_MS)).toBe("closed");
  });

  it("asks nothing more once the API has called it closed, or moved its date, or when it never closes", () => {
    expect(says(CLOSES - 1, NOW.getTime(), { galleryState: "CLOSED" })).toBe("agrees");
    expect(says(CLOSES - 1, NOW.getTime(), { galleryClosesAt: "2026-10-19T12:00:00.000Z" })).toBe("agrees");
    expect(says(CLOSES - 1, NOW.getTime(), { galleryClosesAt: null })).toBe("agrees");
  });

  it("closes an event it only knew as upcoming, and one under review; one that ended early when its day is over", () => {
    expect(says(CLOSES - 1, NOW.getTime(), { galleryState: "UPCOMING" })).toBe("closed");
    expect(says(CLOSES - 1, NOW.getTime(), { status: "UNDER_REVIEW" })).toBe("closed");
    const ended = { deactivatedAt: "2026-10-16T09:00:00.000Z", galleryClosesAt: "2026-10-16T23:59:59.999Z" };
    expect(says(CLOSES - 1, NOW.getTime(), ended)).toBe("agrees");
  });
});

describe("isLastDay", () => {
  it("is true only while an open roll is closing within a day", () => {
    expect(isLastDay(buildEvent({ galleryState: "OPEN", galleryClosesAt: "2026-10-16T17:00:00.000Z" }), NOW)).toBe(
      true,
    );
    expect(isLastDay(buildEvent({ galleryState: "OPEN", galleryClosesAt: "2026-11-01T00:00:00.000Z" }), NOW)).toBe(
      false,
    );
    expect(isLastDay(buildEvent({ galleryState: "UPCOMING" }), NOW)).toBe(false);
  });
});

describe("eventPhotoCount", () => {
  it("takes the roll's photo count when more frames exist than have loaded", () => {
    expect(eventPhotoCount(2, 148)).toBe(148);
  });

  it("takes the loaded frames when more have landed since the roll was read", () => {
    expect(eventPhotoCount(3, 2)).toBe(3);
  });

  it("falls back to the loaded frames when the roll has no photo count", () => {
    expect(eventPhotoCount(0, undefined)).toBe(0);
    expect(eventPhotoCount(4, undefined)).toBe(4);
    expect(eventPhotoCount(4, Number.NaN)).toBe(4);
  });
});

describe("readsTheSame", () => {
  const minute = new Date(NOW.getTime() + 60_000);
  const closing = (galleryClosesAt: string | null) => buildEvent({ galleryState: "OPEN", galleryClosesAt });

  it("holds while the line shows a date or no time at all", () => {
    expect(readsTheSame(closing("2026-11-01T00:00:00.000Z"), NOW, minute)).toBe(true);
    expect(readsTheSame(closing(null), NOW, minute)).toBe(true);
    expect(readsTheSame(buildEvent({ galleryState: "UPCOMING" }), NOW, minute)).toBe(true);
  });

  it("ends as the last day begins, through it, and when the event closes", () => {
    expect(readsTheSame(closing("2026-10-17T12:00:30.000Z"), NOW, minute)).toBe(false);
    expect(readsTheSame(closing("2026-10-16T17:00:00.000Z"), NOW, minute)).toBe(false);
    expect(readsTheSame(closing("2026-10-16T12:00:30.000Z"), NOW, minute)).toBe(false);
  });

  it("ends when the phone slept through the whole last day", () => {
    expect(readsTheSame(closing("2026-10-18T00:00:00.000Z"), NOW, new Date("2026-10-19T00:00:00.000Z"))).toBe(false);
  });
});
