import { BadRequestException } from "@nestjs/common";
import { resolveMetricsRange, startOfReportingDay } from "./metrics-range";

/** 21 December 2026, 15:00 in Toronto. */
const NOW = new Date("2026-12-21T20:00:00.000Z");

describe("resolveMetricsRange", () => {
  it("answers the 30 days up to yesterday, and the 30 before them, when nothing is asked for", () => {
    const range = resolveMetricsRange({}, NOW);

    expect(range).toMatchObject({
      from: "2026-11-21",
      to: "2026-12-20",
      previousFrom: "2026-10-22",
      previousTo: "2026-11-20",
    });
    expect(range.days).toHaveLength(30);
    expect([range.days[0], range.days.at(-1)]).toEqual(["2026-11-21", "2026-12-20"]);
  });

  it("goes by the day it is in Toronto", () => {
    // Already the 22nd in UTC, still the 21st in Toronto.
    expect(resolveMetricsRange({}, new Date("2026-12-22T04:59:59.999Z")).to).toBe("2026-12-20");
    expect(resolveMetricsRange({}, new Date("2026-12-22T05:00:00.000Z")).to).toBe("2026-12-21");
  });

  it("counts back from `to` when only that is given", () => {
    expect(resolveMetricsRange({ to: "2026-03-10" }, NOW)).toMatchObject({ from: "2026-02-09", to: "2026-03-10" });
  });

  it("counts a day once when the clocks change, and across a leap day", () => {
    expect(resolveMetricsRange({ from: "2026-10-31", to: "2026-11-02" }, NOW).days).toEqual([
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(resolveMetricsRange({ from: "2024-03-01", to: "2024-03-02" }, NOW)).toMatchObject({
      previousFrom: "2024-02-28",
      previousTo: "2024-02-29",
      previousDays: ["2024-02-28", "2024-02-29"],
    });
  });

  it.each([
    ["one day", { from: "2026-12-20", to: "2026-12-20" }, 1],
    ["90 days", { from: "2026-09-22", to: "2026-12-20" }, 90],
  ])("takes %s", (_, query, days) => {
    expect(resolveMetricsRange(query, NOW).days).toHaveLength(days);
  });

  it.each([
    ["today", { to: "2026-12-21" }],
    ["a day in the future", { from: "2027-01-01", to: "2027-01-02" }],
    ["91 days", { from: "2026-09-21", to: "2026-12-20" }],
    ["a start after the end", { from: "2026-12-20", to: "2026-12-19" }],
    ["a day the calendar doesn't have", { from: "2026-11-31" }],
  ])("refuses %s", (_, query) => {
    expect(() => resolveMetricsRange(query, NOW)).toThrow(BadRequestException);
  });
});

describe("startOfReportingDay", () => {
  it("is midnight in Toronto, in winter and in summer", () => {
    expect(startOfReportingDay("2026-12-20")).toEqual(new Date("2026-12-20T05:00:00.000Z"));
    expect(startOfReportingDay("2026-07-20")).toEqual(new Date("2026-07-20T04:00:00.000Z"));
  });
});
