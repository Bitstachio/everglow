import { describe, expect, it } from "vitest";
import { formatTick, formatValue } from "@/components/charts/format";
import { scaleFor } from "@/components/charts/scale";
import { formatStorage } from "@/lib/storage";

const GB = 1024 ** 3;

describe("formatValue", () => {
  it.each([
    [96_240, "count", "96,240"],
    [-0, "count", "0"],
    [7.86, "decimal", "7.9"],
    [0.02, "decimal", "0.02"],
    [0.00147, "decimal", "0.0015"],
    [0, "decimal", "0"],
    [0.547, "percent", "55%"],
    [1, "percent", "100%"],
    [0, "percent", "0%"],
    [249 / 250, "percent", "99.6%"],
    [1 / 300, "percent", "0.3%"],
    [9_999 / 10_000, "percent", ">99.9%"],
    [1 / 10_000, "percent", "<0.1%"],
    [286 * GB, "bytes", "286 GB"],
    [GB - 1, "bytes", "1,023 MB"],
    [1.65 * GB, "bytes", "1.6 GB"],
    [1500 * GB, "bytes", "1,500 GB"],
    [0, "bytes", "0 B"],
    [182, "milliseconds", "182 ms"],
    [45, "duration", "45s"],
    [312 * 60, "duration", "5h 12m"],
    [39 * 3600, "duration", "39h"],
    [60 * 3600, "duration", "2.5 days"],
  ] as const)("writes %d as a %s: %s", (value, format, text) => {
    expect(formatValue(value, format)).toBe(text);
  });
});

it("calls a full event 3 GB everywhere, as the events page does", () => {
  const full = 3_221_225_472;
  expect(formatStorage(String(full), String(full))).toBe("3 of 3 GB");
  expect(formatValue(full, "bytes")).toBe("3 GB");
  expect(formatTick(full, full, "bytes")).toBe("3 GB");
});

describe("formatTick", () => {
  it("keeps one unit on the whole axis", () => {
    expect([0, GB / 2, GB].map((tick) => formatTick(tick, GB, "bytes"))).toEqual(["0", "0.5 GB", "1 GB"]);
  });

  it("shortens thousands only once the axis reaches 10,000", () => {
    expect(formatTick(3_000, 3_000)).toBe("3,000");
    expect(formatTick(5_000, 15_000)).toBe("5K");
  });

  it.each([
    ["decimal", 0.002],
    ["percent", 0.0005],
    ["decimal", 9],
  ] as const)("gives every step of a %s axis up to %d its own label", (format, up) => {
    const { ticks, high } = scaleFor({ up, format });
    const labels = ticks.map((tick) => formatTick(tick, high, format));
    expect(new Set(labels).size).toBe(ticks.length);
  });

  it("shows no minus sign below the line", () => {
    expect(formatTick(-20, 30)).toBe("20");
  });
});
