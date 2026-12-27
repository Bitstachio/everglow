import { afterEach, describe, expect, it, vi } from "vitest";
import { canRelease, holdDays, isHeld, keptAfterRelease } from "@/features/reports/holds";
import { endOfDay } from "@/lib/time";

const now = Date.parse("2026-12-18T10:00:00.000Z");
const report = (holdUntil: string | null, authorityReportedAt: string | null = null) => ({
  holdUntil,
  authorityReportedAt,
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("holds", () => {
  it("end when their time has passed", () => {
    expect(isHeld(report("2026-12-18T10:00:01.000Z"), now)).toBe(true);
    expect(isHeld(report("2026-12-18T10:00:00.000Z"), now)).toBe(false);
    expect(isHeld(report(null), now)).toBe(false);
  });

  it.each([
    ["no hold", report(null), false],
    ["a hold", report("2027-06-01T00:00:00.000Z"), true],
    [
      "only the year after a report to the authorities",
      report("2027-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z"),
      false,
    ],
    ["more than that year", report("2028-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z"), true],
    ["a hold long after that year", report("2027-06-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z"), true],
  ])("offers a release only when it would change something: %s", (_name, held, expected) => {
    expect(canRelease(held, now)).toBe(expected);
  });

  it("says what a release leaves", () => {
    expect(keptAfterRelease(report(null, "2026-12-01T10:00:00.000Z"), now)).toBe("2027-12-01T10:00:00.000Z");
    expect(keptAfterRelease(report(null, "2025-01-01T00:00:00.000Z"), now)).toBeNull();
    expect(keptAfterRelease(report(null), now)).toBeNull();
  });

  it.each([
    ["UTC", ["2026-12-19", "2027-03-18", "2029-12-17"]],
    ["America/Los_Angeles", ["2026-12-19", "2027-03-18", "2029-12-17"]],
    ["Pacific/Kiritimati", ["2026-12-20", "2027-03-19", "2029-12-17"]],
  ])("offers only days the API takes, in the future and at most 3 years away: %s", (zone, days) => {
    vi.stubEnv("TZ", zone);
    const { first, usual, last } = holdDays(now);
    expect([first, usual, last]).toEqual(days);
    expect(endOfDay(first)).toBeGreaterThan(now);
    expect(endOfDay(last)).toBeLessThan(Date.parse("2029-12-18T10:00:00.000Z"));
  });

  it("stays within 3 years late on a day that has 25 hours by then", () => {
    vi.stubEnv("TZ", "America/Toronto");
    // 11:30 PM on November 4, which is when the clocks go back in 2029.
    const { last } = holdDays(Date.parse("2026-11-05T04:30:00.000Z"));
    expect(last).toBe("2029-11-03");
    expect(endOfDay(last)).toBeLessThan(Date.parse("2029-11-05T04:30:00.000Z"));
  });
});
