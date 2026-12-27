import { describe, expect, it } from "vitest";
import type { DayStatus } from "@/features/measure/api";
import { countedWords } from "@/features/measure/components/freshness";

const range = { from: "2026-12-18", to: "2026-12-20", days: 3, collectedFrom: "2026-01-01", daysCounted: 3 };
const days = (...statuses: DayStatus[]) => statuses.map((status, index) => ({ day: `2026-12-${18 + index}`, status }));

describe("countedWords", () => {
  it("names the last day that was counted, even after a miss", () => {
    expect(countedWords({ range, days: days("COUNTED", "COUNTED", "COUNTED") })).toBe("Counted up to Dec 20");
    expect(
      countedWords({ range: { ...range, daysCounted: 2 }, days: days("COUNTED", "COUNTED_LATE", "MISSING") }),
    ).toBe("Counted up to Dec 19");
  });

  it("says that it is early while counting is new", () => {
    expect(
      countedWords({
        range: { ...range, collectedFrom: "2026-12-20", daysCounted: 1 },
        days: days("BEFORE_COLLECTION", "BEFORE_COLLECTION", "COUNTED"),
      }),
    ).toBe("Not enough data yet: 1 of 3 days counted");
  });

  it("says when nothing was counted", () => {
    expect(
      countedWords({
        range: { ...range, collectedFrom: null, daysCounted: 0 },
        days: days("BEFORE_COLLECTION", "BEFORE_COLLECTION", "BEFORE_COLLECTION"),
      }),
    ).toBe("Nothing counted yet");
    expect(countedWords({ range: { ...range, daysCounted: 0 }, days: days("MISSING", "MISSING", "MISSING") })).toBe(
      "None of these days was counted",
    );
  });
});
