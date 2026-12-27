import { describe, expect, it } from "vitest";
import { heightOf, labelEvery, scaleFor } from "@/components/charts/scale";

describe("scaleFor", () => {
  it.each([
    [43, [0, 10, 20, 30, 40, 50]],
    [152, [0, 50, 100, 150, 200]],
    [2_870, [0, 1000, 2000, 3000]],
    [3, [0, 1, 2, 3]],
    [1, [0, 1]],
    [0, [0, 1, 2, 3, 4]],
  ])("puts whole, round numbers up to at least %i", (up, ticks) => {
    expect(scaleFor({ up }).ticks).toEqual(ticks);
  });

  it("goes below zero in the same steps", () => {
    expect(scaleFor({ up: 24, down: 14 }).ticks).toEqual([-20, -10, 0, 10, 20, 30]);
  });

  it("rounds bytes in the unit people read them in", () => {
    const GB = 1024 ** 3;
    expect(scaleFor({ up: 286 * GB, format: "bytes" }).ticks).toEqual([0, 100 * GB, 200 * GB, 300 * GB]);
  });

  it("doesn't add a step that rounding errors invented", () => {
    expect(scaleFor({ up: 0.3, format: "decimal" }).ticks).toHaveLength(4);
  });
});

describe("heightOf", () => {
  it("places zero above the bottom when the chart goes below it", () => {
    expect(heightOf(0, scaleFor({ up: 24, down: 14 }))).toBe(40);
  });
});

describe("labelEvery", () => {
  it.each([
    [7, 12, 1],
    [30, 5, 6],
    [90, 5, 30],
    [400, 5, 80],
  ])("fits %i labels into %i by showing every %i", (count, most, every) => {
    expect(labelEvery(count, most)).toBe(every);
  });
});
