import { describe, expect, it } from "vitest";
import type { DayStatus } from "@/features/measure/api";
import { dayPoints, measuredPoints, weekPoints } from "@/features/measure/days";

const day = (date: string, status: DayStatus, n: number | null) => ({ day: `2026-12-${date}`, status, n });

describe("dayPoints", () => {
  it("keeps a missing number missing, and says why", () => {
    const points = dayPoints(
      [
        day("01", "BEFORE_COLLECTION", null),
        day("02", "COUNTED", 0),
        day("03", "MISSING", null),
        day("04", "COUNTED_LATE", 4),
      ],
      ({ n }) => ({ n }),
    );
    expect(points.map(({ label, values, state }) => [label, values.n, state])).toEqual([
      ["Dec 1", null, "before"],
      ["Dec 2", 0, undefined],
      ["Dec 3", null, "missing"],
      ["Dec 4", 4, "late"],
    ]);
  });
});

it("never shows a day as simply counted when its status is newer than this dashboard", () => {
  const points = dayPoints([day("01", "UNKNOWN", 3)], ({ n }) => ({ n }));
  expect(points).toMatchObject([{ values: { n: 3 }, state: "partial" }]);
});

describe("weekPoints", () => {
  const week = (statuses: DayStatus[]) =>
    statuses.map((status, index) =>
      day(String(index + 1).padStart(2, "0"), status, ["MISSING", "BEFORE_COLLECTION"].includes(status) ? null : 2),
    );
  const all = (status: DayStatus) => Array.from({ length: 7 }, () => status);

  it.each<[string, DayStatus[], number | null, string | undefined]>([
    ["every day counted", all("COUNTED"), 14, undefined],
    ["one day counted later", ["COUNTED_LATE", ...all("COUNTED").slice(1)], 14, "late"],
    ["one day missing", ["MISSING", ...all("COUNTED").slice(1)], 12, "partial"],
    ["counting started inside it", [...all("BEFORE_COLLECTION").slice(2), "PARTIAL", "COUNTED"], 4, "partial"],
    ["nothing counted", all("MISSING"), null, "missing"],
    ["before counting", all("BEFORE_COLLECTION"), null, "before"],
  ])("adds up a week with %s", (_, statuses, total, state) => {
    const [point] = weekPoints(week(statuses), ({ n }) => ({ n }));
    expect(point).toMatchObject({ label: "Dec 1", name: "Dec 1 to Dec 7", values: { n: total }, state });
  });

  it("has no gaps in numbers that come without a status", () => {
    const days = week(all("COUNTED")).map(({ day: date }) => ({ day: date, n: 0 }));
    expect(weekPoints(days, ({ n }) => ({ n }))[0]).toMatchObject({ values: { n: 0 }, state: undefined });
  });
});

describe("measuredPoints", () => {
  const days = [null, 5, null, 0].map((bytes, index) => ({
    day: `2026-12-1${index}`,
    status: "COUNTED" as const,
    bytes,
  }));

  it("reads its gaps from the numbers, and keeps a zero", () => {
    const points = measuredPoints(days, "stored", ({ bytes }) => bytes);
    expect(points.map(({ values, state }) => [values.stored, state])).toEqual([
      [null, "before"],
      [5, undefined],
      [null, "missing"],
      [0, undefined],
    ]);
  });
});
