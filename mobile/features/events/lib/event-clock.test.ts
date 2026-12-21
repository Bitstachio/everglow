import { formatEventDay, formatEventRange } from "./event-clock";

const now = new Date("2026-07-03T16:00:00.000Z");

// An event from 1 July that is open for a week: midnight and 23:59 where it is.
test.each([
  ["America/Vancouver", "2026-07-01T07:00:00.000Z", "2026-07-08T06:59:59.999Z"],
  ["America/Toronto", "2026-07-01T04:00:00.000Z", "2026-07-08T03:59:59.999Z"],
  ["America/Halifax", "2026-07-01T03:00:00.000Z", "2026-07-08T02:59:59.999Z"],
  ["America/St_Johns", "2026-07-01T02:30:00.000Z", "2026-07-08T02:29:59.999Z"],
])("an event in %s opens and closes on its own days, whatever the phone's clock", (timezone, opensAt, closesAt) => {
  expect(formatEventDay({ timezone }, opensAt, now)).toBe("Wed, 1 Jul");
  expect(formatEventDay({ timezone }, closesAt, now)).toBe("Tue, 7 Jul");
  expect(formatEventRange({ timezone }, opensAt, closesAt, now)).toBe("Wed, 1 Jul – Tue, 7 Jul");
});

test("the year follows the event's calendar too", () => {
  const newYear = new Date("2027-01-01T05:30:00.000Z"); // 2027 in Toronto, still 2026 in Vancouver.

  expect(formatEventDay({ timezone: "America/Vancouver" }, "2026-12-31T20:00:00.000Z", newYear)).toBe("Thu, 31 Dec");
  expect(formatEventDay({ timezone: "America/Toronto" }, "2026-12-31T20:00:00.000Z", newYear)).toBe("Thu, 31 Dec 2026");
});

test("a calendar day is that day everywhere", () => {
  for (const timezone of ["America/Vancouver", "America/St_Johns", "Pacific/Auckland"]) {
    expect(formatEventDay({ timezone }, "2026-07-01", now)).toBe("Wed, 1 Jul");
  }
});
