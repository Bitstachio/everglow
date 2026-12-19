import { calendarDayIn, clockDiffers, clockFields, startOfDayIn, timeZonePlace } from "./time-zone";

/** "2026-07-07 23:59" in a zone, with the weekday Date would give. */
const read = (iso: string, timeZone?: string) => {
  const { year, month, day, weekday, hour, minute } = clockFields(new Date(iso), timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${weekday} ${year}-${pad(month + 1)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;
};

test.each([
  ["America/Vancouver", "2 2026-07-07 23:59"],
  ["America/Regina", "3 2026-07-08 00:59"],
  ["America/Toronto", "3 2026-07-08 02:59"],
  ["America/Halifax", "3 2026-07-08 03:59"],
  ["America/St_Johns", "3 2026-07-08 04:29"],
  ["Asia/Kolkata", "3 2026-07-08 12:29"],
  ["UTC", "3 2026-07-08 06:59"],
])("reads one moment on the clock in %s", (timeZone, expected) => {
  expect(read("2026-07-08T06:59:59.999Z", timeZone)).toBe(expected);
});

test("follows both clock changes", () => {
  expect(read("2026-03-08T06:59:00.000Z", "America/Toronto")).toBe("0 2026-03-08 01:59");
  expect(read("2026-03-08T07:00:00.000Z", "America/Toronto")).toBe("0 2026-03-08 03:00");
  expect(read("2026-11-01T05:30:00.000Z", "America/Toronto")).toBe("0 2026-11-01 01:30");
  expect(read("2026-11-01T06:30:00.000Z", "America/Toronto")).toBe("0 2026-11-01 01:30");
});

test("midnight is hour 0 of the new day, not 24 of the old one", () => {
  expect(read("2026-07-01T04:00:00.000Z", "America/Toronto")).toBe("3 2026-07-01 00:00");
});

test("a missing or unknown zone reads on the phone's clock", () => {
  const date = new Date(2026, 6, 7, 21, 5);
  const here = { year: 2026, month: 6, day: 7, weekday: 2, hour: 21, minute: 5 };

  expect(clockFields(date)).toEqual(here);
  expect(clockFields(date, "Mars/Olympus_Mons")).toEqual(here);
  expect(clockDiffers(date, "Mars/Olympus_Mons")).toBe(false);
});

test("the calendar day in a zone is that day's midnight on the phone", () => {
  expect(calendarDayIn(new Date("2026-07-08T03:30:00.000Z"), "America/Vancouver")).toEqual(new Date(2026, 6, 7));
  expect(calendarDayIn(new Date("2026-07-08T03:30:00.000Z"), "America/Halifax")).toEqual(new Date(2026, 6, 8));
});

test("says when a clock elsewhere shows something else", () => {
  const phone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = new Date("2026-07-08T06:59:59.999Z");

  expect(clockDiffers(date, phone)).toBe(false);
  // Nepal is a quarter of an hour off every other clock, so no phone running this test shares it.
  expect(clockDiffers(date, "Asia/Kathmandu")).toBe(true);
});

test("names a zone after its place", () => {
  expect(timeZonePlace("America/Vancouver")).toBe("Vancouver");
  expect(timeZonePlace("America/St_Johns")).toBe("St Johns");
  expect(timeZonePlace("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
  expect(timeZonePlace("UTC")).toBe("UTC");
});

test.each([
  ["America/Vancouver", [2026, 6, 1], "2026-07-01T07:00:00.000Z"],
  ["America/St_Johns", [2026, 6, 1], "2026-07-01T02:30:00.000Z"],
  ["Asia/Kathmandu", [2026, 6, 1], "2026-06-30T18:15:00.000Z"],
  ["Pacific/Auckland", [2026, 6, 1], "2026-06-30T12:00:00.000Z"],
  ["Pacific/Honolulu", [2026, 6, 1], "2026-07-01T10:00:00.000Z"],
  // The days on which clocks change, and the days after.
  ["America/Toronto", [2026, 2, 8], "2026-03-08T05:00:00.000Z"],
  ["America/Toronto", [2026, 2, 9], "2026-03-09T04:00:00.000Z"],
  ["America/Toronto", [2026, 10, 1], "2026-11-01T04:00:00.000Z"],
  ["America/Toronto", [2026, 10, 2], "2026-11-02T05:00:00.000Z"],
  // Clocks go forward at midnight: the day begins at 01:00.
  ["America/Havana", [2026, 2, 8], "2026-03-08T05:00:00.000Z"],
  // The day after the last of a month or year.
  ["America/Halifax", [2026, 11, 32], "2027-01-01T04:00:00.000Z"],
] as const)("a day in %s, %j, begins at %s", (timeZone, [year, month, day], expected) => {
  expect(startOfDayIn(year, month, day, timeZone).toISOString()).toBe(expected);
});

test("a day in an unknown zone begins at the phone's midnight", () => {
  expect(startOfDayIn(2026, 6, 1)).toEqual(new Date(2026, 6, 1));
  expect(startOfDayIn(2026, 6, 1, "Mars/Olympus_Mons")).toEqual(new Date(2026, 6, 1));
});
