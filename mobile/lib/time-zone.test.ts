import { calendarDayIn, clockDiffers, clockFields, timeZonePlace } from "./time-zone";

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
  expect(timeZonePlace("America/St_Johns")).toBe("St. John’s");
  expect(timeZonePlace("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
  expect(timeZonePlace("UTC")).toBe("UTC");
});

test("names a fixed offset the way round it means", () => {
  expect(timeZonePlace("Etc/GMT+5")).toBe("UTC−5");
  expect(timeZonePlace("Etc/GMT-10")).toBe("UTC+10");
  expect(timeZonePlace("Etc/UTC")).toBe("UTC");
  expect(timeZonePlace("UTC")).toBe("UTC");
});
