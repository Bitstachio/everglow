import { describe, expect, it, vi } from "vitest";
import { deadlineNote, goneWords, highestWeek, reasonAdvice, weekAdvice } from "@/features/measure/screens/safety";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

const week = (label: string, removed: number, open: number) => ({
  label,
  name: label,
  values: { removed, dismissed: 0, open },
});

describe("deadlineNote", () => {
  const images = { limitHours: 48, closed: 3, inTime: 2, open: 0, overdue: 0 };

  it("is an alert as soon as one report is past the legal deadline", () => {
    expect(deadlineNote({ ...images, open: 2, overdue: 1 })).toMatchObject({
      tone: "red",
      text: "1 report of an intimate image has been open for more than 48 hours. Decide it now.",
    });
    expect(deadlineNote({ ...images, open: 2, overdue: 2 })?.text).toBe(
      "2 reports of intimate images have been open for more than 48 hours. Decide them now.",
    );
  });

  it("is a reminder while there is still time, and says so when none is open", () => {
    expect(deadlineNote({ ...images, open: 1 })).toMatchObject({
      tone: "amber",
      text: "1 report of an intimate image is open. Decide it within 48 hours of when it came in.",
    });
    expect(deadlineNote(images)).toMatchObject({
      tone: "green",
      text: "No report of an intimate image is open. Each has to be decided within 48 hours.",
    });
  });
});

describe("weekAdvice", () => {
  it("points at reports that stayed open for weeks", () => {
    expect(weekAdvice([week("Nov 23", 4, 0), week("Nov 30", 4, 2), week("Dec 7", 3, 1), week("Dec 14", 3, 5)])).toBe(
      "2 reports are still open after more than two weeks, the oldest from the week of Nov 30. Start with those.",
    );
  });

  it("says nothing while only new reports are open", () => {
    expect(weekAdvice([week("Nov 30", 30, 0), week("Dec 7", 3, 1), week("Dec 14", 3, 5)])).toBeUndefined();
  });
});

describe("highestWeek", () => {
  it("names the week with the most reports", () => {
    expect(highestWeek([week("Nov 30", 14, 0), week("Dec 7", 3, 1)])).toBe("The most were 14, in the week of Nov 30.");
  });

  it("names no week when several are equally high, or when there were no reports", () => {
    expect(highestWeek([week("Nov 30", 14, 0), week("Dec 7", 13, 1)])).toBe("The most in one week were 14.");
    expect(highestWeek([week("Nov 30", 0, 0)])).toBe("");
  });

  it("counts the reports that the chart leaves out", () => {
    const gone = { ...week("Dec 7", 3, 0), values: { removed: 3, dismissed: 0, open: 0, targetGone: 12 } };
    expect(highestWeek([week("Nov 30", 14, 0), gone])).toBe("The most were 15, in the week of Dec 7.");
    expect(goneWords(12)).toBe(
      "12 reports were closed because what was reported is gone. They are counted above, but not drawn.",
    );
    expect(goneWords(0)).toBe("");
  });

  it("speaks of a single report", () => {
    expect(highestWeek([week("Nov 30", 1, 0), week("Dec 7", 0, 0)])).toBe("The most was 1, in the week of Nov 30.");
    expect(highestWeek([week("Nov 30", 1, 0), week("Dec 7", 0, 1)])).toBe("The most in one week was 1.");
  });
});

describe("reasonAdvice", () => {
  const reason = (name: string, removed: number, dismissed: number) => ({
    reason: name,
    filed: removed + dismissed,
    open: 0,
    removed,
    dismissed,
    targetGone: 0,
  });

  it("names the reason people are wrong about most", () => {
    expect(reasonAdvice([reason("SPAM", 14, 5), reason("OTHER", 3, 10)])).toBe(
      "10 of 13 decided “Other” reports were dismissed. Read a few to see why.",
    );
    expect(reasonAdvice([reason("VIOLENCE", 2, 10), reason("OTHER", 5, 10)])).toContain("“Violence”");
  });

  it("says nothing from a few reports, or when people are mostly right", () => {
    expect(reasonAdvice([reason("OTHER", 0, 9), reason("SPAM", 14, 5)])).toBeUndefined();
  });
});
