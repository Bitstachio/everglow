import { describe, expect, it } from "vitest";
import { lastDays, longDay, periodFrom, shortDay } from "@/features/measure/period";

describe("lastDays", () => {
  it("ends yesterday, because today isn't over", () => {
    expect(lastDays(30, Date.parse("2026-12-21T15:00:00Z"))).toEqual({
      days: 30,
      from: "2026-11-21",
      to: "2026-12-20",
    });
  });

  it("follows the date in Toronto, not in London", () => {
    // 11:30 PM on the 20th in Toronto, already the 21st in UTC.
    expect(lastDays(7, Date.parse("2026-12-21T04:30:00Z")).to).toBe("2026-12-19");
  });

  it("counts whole days across a clock change", () => {
    expect(lastDays(7, Date.parse("2026-11-04T15:00:00Z"))).toEqual({ days: 7, from: "2026-10-28", to: "2026-11-03" });
  });
});

describe("periodFrom", () => {
  it.each([
    ["90", 90],
    ["7", 7],
    [undefined, 30],
    ["31", 30],
    ["1e9", 30],
    [["7", "90"], 30],
  ])("reads %s as %i days", (value, days) => {
    expect(periodFrom(value).days).toBe(days);
  });
});

describe("day names", () => {
  it("keeps the day it was given, wherever the server is", () => {
    expect(shortDay("2026-12-20")).toBe("Dec 20");
    expect(longDay("2026-12-20")).toBe("Sun, Dec 20");
  });
});
