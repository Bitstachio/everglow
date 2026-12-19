import { gallerySchedule, scheduleByCurrentRules } from "./gallery-schedule";

const HOUR_MS = 60 * 60 * 1000;
const VANCOUVER = "America/Vancouver";

describe("scheduleByCurrentRules", () => {
  /** An event on 1 December 2026, created long before, whose stored moments are `hours` off today's rules. */
  const stored = (hours: number, createdAt = new Date("2026-01-15T20:00:00.000Z"), timezone = VANCOUVER) => {
    const { galleryOpensAt, galleryClosesAt } = gallerySchedule("2026-12-01", timezone, 7, createdAt);
    const shift = (time: Date) => new Date(time.getTime() + hours * HOUR_MS);
    return {
      date: new Date("2026-12-01T00:00:00.000Z"),
      timezone,
      galleryWindowDays: 7,
      galleryOpensAt: galleryOpensAt === createdAt ? createdAt : shift(galleryOpensAt),
      galleryClosesAt: shift(galleryClosesAt as Date),
    };
  };
  const { galleryOpensAt, galleryClosesAt } = stored(0);

  it("moves nothing while the stored moments are the event's midnights", () => {
    expect(scheduleByCurrentRules(stored(0), new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
    expect(scheduleByCurrentRules(stored(0), new Date("2026-12-03T00:00:00.000Z"))).toBeNull();
  });

  it.each([-1, -0.5, 0.5, 1])("moves an upcoming gallery that is %d hours off to its midnights", (hours) => {
    expect(scheduleByCurrentRules(stored(hours), new Date("2026-11-20T00:00:00.000Z"))).toEqual({
      galleryOpensAt,
      galleryClosesAt,
    });
  });

  it.each([-1, 1])("moves only the closing of an open gallery that is %d hours off", (hours) => {
    const event = stored(hours);

    // An hour early is 23:00 the evening before: the last day must not become a day earlier too.
    expect(scheduleByCurrentRules(event, new Date("2026-12-03T00:00:00.000Z"))).toEqual({
      galleryOpensAt: event.galleryOpensAt,
      galleryClosesAt,
    });
  });

  it("counts the window of an event created after its day from the day it opened", () => {
    const createdAt = new Date("2026-12-04T03:30:00.000Z");
    const right = gallerySchedule("2026-12-01", VANCOUVER, 7, createdAt);

    expect(scheduleByCurrentRules(stored(0, createdAt), new Date("2026-12-05T00:00:00.000Z"))).toBeNull();
    expect(scheduleByCurrentRules(stored(1, createdAt), new Date("2026-12-05T00:00:00.000Z"))).toEqual(right);
  });

  it("leaves a closing alone that someone set on purpose", () => {
    expect(scheduleByCurrentRules(stored(24), new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
    expect(scheduleByCurrentRules(stored(-3), new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
  });

  it("moves the opening of a gallery that never closes", () => {
    const event = { ...stored(1), galleryWindowDays: null, galleryClosesAt: null };

    expect(scheduleByCurrentRules(event, new Date("2026-11-20T00:00:00.000Z"))).toEqual({
      galleryOpensAt,
      galleryClosesAt: null,
    });
  });

  it.each(["2026-03-08", "2026-11-01"])("agrees with the schedule of an event that starts on %s", (date) => {
    for (const timezone of ["America/Toronto", "America/St_Johns", "America/Halifax", "America/Los_Angeles"]) {
      const event = {
        date: new Date(`${date}T00:00:00.000Z`),
        timezone,
        galleryWindowDays: 3,
        ...gallerySchedule(date, timezone, 3, new Date("2026-01-15T20:00:00.000Z")),
      };
      expect(scheduleByCurrentRules(event, new Date("2026-02-01T00:00:00.000Z"))).toBeNull();
    }
  });
});
