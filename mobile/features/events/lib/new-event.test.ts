import {
  addMonths,
  calendarDateString,
  calendarMonth,
  defaultEventDate,
  galleryWindow,
  onDay,
  parseEventDate,
  eventDay,
  startOfMonth,
  WEEKDAY_INITIALS,
} from "./new-event";

// Local calendar days throughout: the app no longer picks a time of day.
const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s);

test("a new roll starts on today's calendar day", () => {
  expect(defaultEventDate(at(2026, 11, 7, 9, 41))).toEqual(at(2026, 11, 7));
  expect(defaultEventDate(at(2026, 11, 7, 22, 35))).toEqual(at(2026, 11, 7));
});

test("formats and parses calendar days without a UTC shift", () => {
  expect(calendarDateString(at(2026, 11, 7, 19))).toBe("2026-11-07");
  expect(parseEventDate("2026-11-07")).toEqual(at(2026, 11, 7));
  expect(parseEventDate("2026-11-07T19:00:00.000Z")).toEqual(at(2026, 11, 7));
});

test("the gallery opens on the date, or now if that has started, for N local days", () => {
  const now = at(2026, 11, 1, 12);
  expect(galleryWindow(at(2026, 11, 7), 7, now)).toEqual({
    opensAt: at(2026, 11, 7),
    closesAt: new Date(2026, 10, 13, 23, 59, 59, 999),
  });
  expect(galleryWindow(at(2026, 10, 20), 3, now).opensAt).toEqual(now);
  // Past event date: N days from the local day it actually opens (today).
  expect(galleryWindow(at(2026, 10, 20), 3, now).closesAt).toEqual(new Date(2026, 10, 3, 23, 59, 59, 999));
  expect(galleryWindow(at(2026, 11, 7), null, now).closesAt).toBeNull();
});

test("names the day the way the label says it", () => {
  const now = at(2026, 11, 7, 9);
  expect(eventDay(at(2026, 11, 7, 20), now)).toBe("today");
  expect(eventDay(at(2026, 11, 8), now)).toBe("tomorrow");
  expect(eventDay(at(2026, 11, 9), now)).toBe("date");
});

test("lays a month out from Sunday, shading the days the roll is open", () => {
  // 1 November 2026 is a Sunday. Seven local days: 7 through 13.
  const days = calendarMonth(at(2026, 11, 1), {
    selected: at(2026, 11, 7),
    window: { opensAt: at(2026, 11, 7), closesAt: at(2026, 11, 13, 23, 59, 59) },
    today: at(2026, 11, 3, 10),
    latest: at(2026, 11, 28, 10),
  });
  const state = (day: number) => days.find((cell) => cell.date?.getDate() === day)?.state;

  expect(days).toHaveLength(30);
  expect(state(2)).toBe("unavailable");
  expect(state(3)).toBe("open");
  expect(state(7)).toBe("selected");
  expect([8, 9, 10, 11, 12, 13].map(state)).toEqual(Array(6).fill("window"));
  expect(state(14)).toBe("open");
  expect(state(28)).toBe("open");
  expect(state(29)).toBe("unavailable");

  const december = calendarMonth(at(2026, 12, 1), {
    selected: at(2026, 12, 25),
    window: { opensAt: at(2026, 12, 25), closesAt: null },
    today: at(2026, 12, 1),
    latest: at(2027, 12, 1),
  });
  // 1 December 2026 is a Tuesday: two blank cells first.
  expect(december.slice(0, 2).map((cell) => cell.date)).toEqual([null, null]);
  expect(december.filter((cell) => cell.state === "window")).toHaveLength(0);
});

test("moves a selection onto another day", () => {
  expect(onDay(at(2026, 11, 7, 19, 30), at(2026, 12, 24))).toEqual(at(2026, 12, 24));
  expect(startOfMonth(at(2026, 11, 7))).toEqual(at(2026, 11, 1));
  expect(addMonths(at(2026, 12, 1), 1)).toEqual(at(2027, 1, 1));
});

test("prints weekday initials from Sunday", () => {
  expect(WEEKDAY_INITIALS).toEqual(["S", "M", "T", "W", "T", "F", "S"]);
});
