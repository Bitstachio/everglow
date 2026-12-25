import { afterEach, describe, expect, it, vi } from "vitest";
import { DAY, dayOf, endOfDay, formatAgo, formatDate, formatLeft, formatUntil, HOUR, MINUTE } from "@/lib/time";

const now = Date.parse("2026-12-18T19:12:00Z");

describe("formatAgo", () => {
  it.each([
    [30_000, "Just now"],
    [12 * MINUTE, "12 min ago"],
    [59 * MINUTE + 59_000, "59 min ago"],
    [39 * HOUR + 50 * MINUTE, "39h ago"],
    [2 * DAY, "2 days ago"],
    [400 * DAY, "400 days ago"],
  ])("%i ms ago is %s", (ms, text) => {
    expect(formatAgo(now - ms, now)).toBe(text);
  });

  it("isn't confused by a server clock that runs a little ahead", () => {
    expect(formatAgo(now + 5_000, now)).toBe("Just now");
  });
});

describe("formatLeft", () => {
  it.each([
    [9 * HOUR + 59 * MINUTE, "9h"],
    [45 * MINUTE, "45 min"],
    [30_000, "Under 1 min"],
    [-30_000, "Just over"],
    [-3 * HOUR, "3h over"],
    [-5 * DAY, "5 days over"],
  ])("%i ms is %s", (ms, text) => {
    expect(formatLeft(now + ms, now)).toBe(text);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("formatDate", () => {
  const at = Date.parse("2026-12-19T03:12:00Z");

  it("follows the time zone, day included", () => {
    expect(formatDate(at, { style: "minute", timeZone: "UTC" })).toBe("Dec 19, 2026, 3:12 AM");
    expect(formatDate(at, { style: "minute", timeZone: "America/Toronto" })).toBe("Dec 18, 2026, 10:12 PM");
    expect(formatDate(at, { style: "date", timeZone: "America/Toronto" })).toBe("Dec 18, 2026");
  });

  it("reads the same in Safari, which puts “at” between a date and a time", () => {
    const { DateTimeFormat } = Intl;
    class SafariFormat {
      format: (when: number) => string;
      constructor(locale: string, options: Intl.DateTimeFormatOptions) {
        const { format } = new DateTimeFormat(locale, options);
        this.format = (when) => format(when).replace(/, (?=\d+:)/, " at ");
      }
    }
    vi.stubGlobal("Intl", { DateTimeFormat: SafariFormat });
    expect(formatDate(at, { style: "minute", timeZone: "UTC" })).toBe("Dec 19, 2026, 3:12 AM");
  });
});

describe("formatUntil", () => {
  it.each([
    [7 * DAY + HOUR, "in 7 days"],
    [47 * HOUR, "in 47h"],
    [MINUTE / 2, "in under 1 min"],
    [0, "now"],
    [-DAY, "now"],
  ])("%s ms ahead is %s", (ms, text) => {
    expect(formatUntil(now + ms, now)).toBe(text);
  });
});

describe("a day where the reader is", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["America/Toronto", "2027-02-10", "2027-02-11T04:59:59.999Z"],
    ["America/Los_Angeles", "2027-02-10", "2027-02-11T07:59:59.999Z"],
    ["America/St_Johns", "2027-02-10", "2027-02-11T03:29:59.999Z"],
    ["Asia/Kolkata", "2027-02-10", "2027-02-10T18:29:59.999Z"],
    ["Pacific/Kiritimati", "2027-02-10", "2027-02-10T09:59:59.999Z"],
    ["America/Toronto", "2027-12-31", "2028-01-01T04:59:59.999Z"],
    // The clocks change on these days: 23 and 25 hours.
    ["America/Toronto", "2027-03-14", "2027-03-15T03:59:59.999Z"],
    ["America/Toronto", "2027-11-07", "2027-11-08T04:59:59.999Z"],
    // At midnight itself: the last hour comes twice, the next day starts at 1 AM, and the next day starts twice.
    ["America/Santiago", "2027-04-03", "2027-04-04T03:59:59.999Z"],
    ["America/Santiago", "2027-09-04", "2027-09-05T03:59:59.999Z"],
    ["America/Havana", "2027-11-06", "2027-11-07T03:59:59.999Z"],
  ])("in %s, %s ends at %s", (zone, day, end) => {
    vi.stubEnv("TZ", zone);
    expect(new Date(endOfDay(day)).toISOString()).toBe(end);
    expect(dayOf(endOfDay(day))).toBe(day);
    expect(dayOf(endOfDay(day) + 1)).not.toBe(day);
  });
});
