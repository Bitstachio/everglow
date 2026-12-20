import { daysUntilLastGalleryDay, endOfLocalDay, isGalleryNoticeTime } from "./gallery-notice-hours";
import { gallerySchedule } from "./gallery-schedule";

const TORONTO = "America/Toronto";

describe("isGalleryNoticeTime", () => {
  const never = { timezone: TORONTO, galleryClosesAt: null };

  it.each([
    ["at midnight", "2026-07-01T04:00:00.000Z", false],
    ["just before 09:00", "2026-07-01T12:59:59.999Z", false],
    ["at 09:00", "2026-07-01T13:00:00.000Z", true],
    ["just before 21:00", "2026-07-02T00:59:59.999Z", true],
    ["at 21:00", "2026-07-02T01:00:00.000Z", false],
    ["at 09:00 in winter", "2026-12-01T14:00:00.000Z", true],
    ["at 08:00 in winter, 09:00 by the summer clock", "2026-12-01T13:00:00.000Z", false],
    ["at 09:00 on the day clocks go forward", "2026-03-08T13:00:00.000Z", true],
    ["just before it that day", "2026-03-08T12:59:59.999Z", false],
    ["at 09:00 on the day clocks go back", "2026-11-01T14:00:00.000Z", true],
    ["just before it that day", "2026-11-01T13:59:59.999Z", false],
  ])("%s: %s", (_, now, expected) => {
    expect(isGalleryNoticeTime(never, new Date(now))).toBe(expected);
  });

  it("goes out late in the evening only when the gallery closes before the next morning", () => {
    const at23 = new Date("2026-07-02T03:00:00.000Z");

    expect(
      isGalleryNoticeTime({ timezone: TORONTO, galleryClosesAt: new Date("2026-07-02T03:59:59.999Z") }, at23),
    ).toBe(true);
    expect(
      isGalleryNoticeTime({ timezone: TORONTO, galleryClosesAt: new Date("2026-07-03T03:59:59.999Z") }, at23),
    ).toBe(false);
  });

  it("still waits for the morning in the first hours of a gallery's only day", () => {
    const { galleryClosesAt } = gallerySchedule("2026-07-01", TORONTO, 1, new Date("2026-06-01T00:00:00.000Z"));

    expect(isGalleryNoticeTime({ timezone: TORONTO, galleryClosesAt }, new Date("2026-07-01T04:05:00.000Z"))).toBe(
      false,
    );
  });
});

describe("daysUntilLastGalleryDay", () => {
  it.each([
    ["the last day", "2026-07-07T13:00:00.000Z", 0],
    ["the last minute", "2026-07-08T03:59:00.000Z", 0],
    ["the day before", "2026-07-06T13:00:00.000Z", 1],
    ["the last minute of the day before", "2026-07-07T03:59:00.000Z", 1],
    ["a week before", "2026-06-30T13:00:00.000Z", 7],
  ])("on %s", (_, now, days) => {
    const galleryClosesAt = new Date("2026-07-08T03:59:59.999Z");

    expect(daysUntilLastGalleryDay({ timezone: TORONTO, galleryClosesAt }, new Date(now))).toBe(days);
  });

  it.each([
    ["forward", "2026-03-01T14:00:00.000Z", "2026-03-09T03:59:59.999Z"],
    ["back", "2026-10-25T13:00:00.000Z", "2026-11-02T04:59:59.999Z"],
  ])("counts calendar days over a week in which clocks go %s", (_, now, closesAt) => {
    expect(daysUntilLastGalleryDay({ timezone: TORONTO, galleryClosesAt: new Date(closesAt) }, new Date(now))).toBe(7);
  });

  it("counts midnight itself as the end of the day before", () => {
    const galleryClosesAt = new Date("2026-07-08T04:00:00.000Z");

    expect(daysUntilLastGalleryDay({ timezone: TORONTO, galleryClosesAt }, new Date("2026-07-07T13:00:00.000Z"))).toBe(
      0,
    );
  });
});

describe("endOfLocalDay", () => {
  it("is the last millisecond of the event's day, not of the UTC day", () => {
    expect(endOfLocalDay(TORONTO, new Date("2026-07-02T00:30:00.000Z"))).toEqual(new Date("2026-07-02T03:59:59.999Z"));
  });
});
