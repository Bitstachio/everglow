import { DateTime } from "luxon";
import {
  daysUntilLastGalleryDay,
  endOfLocalDay,
  isGalleryNoticeTime,
  isNewPhotosDay,
  membersToNotify,
  nextNoticeMorning,
} from "./gallery-notice-hours";
import { gallerySchedule } from "./gallery-schedule";

const TORONTO = "America/Toronto";
const VANCOUVER = "America/Vancouver";
const HALIFAX = "America/Halifax";
const ST_JOHNS = "America/St_Johns";

const at = (local: string, timezone: string): Date => DateTime.fromISO(local, { zone: timezone }).toJSDate();

describe("isGalleryNoticeTime", () => {
  const isTime = (now: string, closesAt: string | null = null) =>
    isGalleryNoticeTime(
      {
        timezone: TORONTO,
        dayStart: DateTime.fromISO(now, { zone: TORONTO }).startOf("day").toJSDate(),
        galleryClosesAt: closesAt === null ? null : new Date(closesAt),
      },
      new Date(now),
    );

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
    expect(isTime(now)).toBe(expected);
  });

  it("goes out late in the evening only when the gallery closes before the next morning", () => {
    const at23 = "2026-07-02T03:00:00.000Z";

    expect(isTime(at23, "2026-07-02T03:59:59.999Z")).toBe(true);
    expect(isTime(at23, "2026-07-03T03:59:59.999Z")).toBe(false);
  });

  it("never goes out between midnight and 09:00, even when the gallery closes before then", () => {
    // 23:00 on the last day in Vancouver is 03:00 in Halifax.
    const now = at("2026-07-03T23:00", VANCOUVER);
    const galleryClosesAt = at("2026-07-03T23:59:59.999", VANCOUVER);

    expect(
      isGalleryNoticeTime({ timezone: HALIFAX, dayStart: at("2026-07-03T00:00", VANCOUVER), galleryClosesAt }, now),
    ).toBe(false);
  });

  it("still waits for the morning in the first hours of a gallery's only day", () => {
    const { galleryClosesAt } = gallerySchedule("2026-07-01", TORONTO, 1, new Date("2026-06-01T00:00:00.000Z"));

    expect(isTime("2026-07-01T04:05:00.000Z", galleryClosesAt?.toISOString())).toBe(false);
  });

  it.each<[string, string, string, string]>([
    ["Vancouver", "Halifax", "2026-07-01", "2026-07-01T09:00"],
    ["Vancouver", "St_Johns", "2026-07-01", "2026-07-01T09:00"],
    ["Halifax", "Vancouver", "2026-07-01", "2026-07-01T09:00"],
    ["St_Johns", "Vancouver", "2026-07-01", "2026-07-01T09:00"],
    ["Toronto", "Halifax", "2026-03-08", "2026-03-08T09:00"],
    ["Halifax", "Toronto", "2026-11-01", "2026-11-01T09:00"],
  ])("an event day in %s starts for someone in %s at their own 09:00: %s", (event, person, date, morning) => {
    const dayStart = at(date, `America/${event}`);
    const timezone = `America/${person}`;
    const first = at(morning, timezone).getTime();

    // Every quarter of an hour from the start of the event's day until their 09:00.
    for (let time = dayStart.getTime(); time < first; time += 15 * 60_000) {
      expect(isGalleryNoticeTime({ timezone, dayStart, galleryClosesAt: null }, new Date(time))).toBe(false);
    }
    expect(isGalleryNoticeTime({ timezone, dayStart, galleryClosesAt: null }, new Date(first))).toBe(true);
  });
});

describe("membersToNotify", () => {
  const member = (userId: string, timezone?: string) => ({
    userId,
    user: { devices: timezone ? [{ timezone }] : [] },
  });
  const members = [
    member("halifax", HALIFAX),
    member("newfoundland", ST_JOHNS),
    member("toronto", TORONTO),
    member("vancouver", VANCOUVER),
    member("unknown"),
  ];
  const day = at("2026-07-01T00:00", TORONTO);

  it.each<[string, string[]]>([
    ["2026-07-01T07:15", []],
    ["2026-07-01T07:30", ["newfoundland"]],
    ["2026-07-01T08:00", ["halifax", "newfoundland"]],
    ["2026-07-01T09:00", ["halifax", "newfoundland", "toronto", "unknown"]],
    ["2026-07-01T12:00", ["halifax", "newfoundland", "toronto", "vancouver", "unknown"]],
    ["2026-07-01T22:00", ["vancouver"]],
  ])("at %s at an event in Toronto: %j", (now, expected) => {
    expect(membersToNotify(members, { timezone: TORONTO, galleryClosesAt: null }, day, at(now, TORONTO))).toEqual(
      expected,
    );
  });
});

describe("nextNoticeMorning", () => {
  it.each<[string, string, string | null]>([
    ["in the evening", "2026-07-01T21:00", "2026-07-02T09:00"],
    ["after midnight", "2026-07-02T00:30", "2026-07-02T09:00"],
    ["just before 09:00", "2026-07-02T08:59", "2026-07-02T09:00"],
    ["at 09:00", "2026-07-02T09:00", null],
    ["just before 21:00", "2026-07-02T20:59", null],
    ["the night clocks go forward", "2026-03-07T23:00", "2026-03-08T09:00"],
    ["the night clocks go back", "2026-10-31T23:00", "2026-11-01T09:00"],
  ])("%s", (_, now, morning) => {
    expect(nextNoticeMorning(TORONTO, at(now, TORONTO))).toEqual(morning && at(morning, TORONTO));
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

describe("isNewPhotosDay", () => {
  const newPhotosDays = (date: string, days: number, timezone = TORONTO): number[] => {
    const event = { timezone, galleryWindowDays: days, ...gallerySchedule(date, timezone, days, new Date(0)) };
    const first = DateTime.fromISO(`${date}T12:00`, { zone: timezone });
    // From the day before the event until the day after it, counted from 1.
    return Array.from({ length: days + 2 }, (_, day) => day).filter((day) =>
      isNewPhotosDay(event, first.plus({ days: day - 1 }).toJSDate()),
    );
  };

  it.each([
    [1, []],
    [3, []],
    [4, [2]],
    [7, [2, 3, 4, 5]],
    [13, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    // Day 7 is when people hear that it closes in 7 days.
    [14, [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]],
  ])("leaves out the first day, the last two and the day of the 7-day reminder: %i days", (days, expected) => {
    expect(newPhotosDays("2026-07-01", days)).toEqual(expected);
  });

  it.each(["2026-03-07", "2026-10-31"])("counts days, not hours, when the clocks change: from %s", (date) => {
    expect(newPhotosDays(date, 7)).toEqual([2, 3, 4, 5]);
  });

  it("takes the next day for the second of an event moved to today late in the evening", () => {
    const schedule = gallerySchedule("2026-07-01", TORONTO, 7, at("2026-07-01T22:10", TORONTO));
    const event = { timezone: TORONTO, galleryWindowDays: 7, ...schedule };

    expect(isNewPhotosDay(event, at("2026-07-01T23:45", TORONTO))).toBe(false);
    expect(isNewPhotosDay(event, at("2026-07-02T12:00", TORONTO))).toBe(true);
  });

  it("goes by the event's calendar, from midnight to midnight", () => {
    const event = {
      timezone: TORONTO,
      galleryWindowDays: 7,
      ...gallerySchedule("2026-07-01", TORONTO, 7, new Date(0)),
    };

    expect(isNewPhotosDay(event, at("2026-07-01T23:45", TORONTO))).toBe(false);
    expect(isNewPhotosDay(event, at("2026-07-02T00:00", TORONTO))).toBe(true);
    expect(isNewPhotosDay(event, at("2026-07-05T23:45", TORONTO))).toBe(true);
    expect(isNewPhotosDay(event, at("2026-07-06T00:00", TORONTO))).toBe(false);
  });
});
