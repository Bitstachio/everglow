import { describe, expect, it } from "vitest";
import {
  hasNumbers,
  type Point,
  type PointState,
  runsOf,
  type Series,
  sumOf,
  trimBefore,
} from "@/components/charts/points";

const series: Series[] = [
  { key: "a", name: "A", color: "blue" },
  { key: "b", name: "B", color: "teal" },
];

const point = (values: Point["values"], state?: PointState): Point => ({ label: "", name: "", values, state });

describe("hasNumbers", () => {
  it("counts a zero as a number, and a gap as none", () => {
    expect(hasNumbers([point({ a: null }), point({ a: 0 })], series)).toBe(true);
    expect(hasNumbers([point({ a: null }), point({})], series)).toBe(false);
  });
});

describe("sumOf", () => {
  it("is null, not 0, when no part was measured", () => {
    expect(sumOf(point({ a: null, b: null }), series)).toBeNull();
    expect(sumOf(point({ a: 0, b: 0 }), series)).toBe(0);
    expect(sumOf(point({ a: 2, b: null }), series)).toBe(2);
  });
});

describe("runsOf", () => {
  it("joins neighbors into one gap", () => {
    const states = [undefined, "missing", "missing", undefined, "missing"] as const;
    const points = states.map((state) => point({}, state));
    expect(runsOf(points, "missing")).toEqual([
      { start: 1, length: 2 },
      { start: 4, length: 1 },
    ]);
  });
});

describe("trimBefore", () => {
  const history = (before: number, counted: number) => [
    ...Array.from({ length: before }, () => point({ a: null }, "before")),
    ...Array.from({ length: counted }, () => point({ a: 1 })),
  ];

  it.each([
    [30, 0, 7],
    [29, 1, 7],
    [27, 3, 7],
    [10, 20, 20],
    [0, 30, 30],
    [0, 3, 3],
  ])("turns %i days before counting and %i after into %i", (before, counted, shown) => {
    const trimmed = trimBefore(history(before, counted), 7);
    expect(trimmed).toHaveLength(shown);
    expect(trimmed.filter(({ state }) => state !== "before")).toHaveLength(counted);
  });
});
