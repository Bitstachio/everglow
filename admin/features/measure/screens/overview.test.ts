import { describe, expect, it, vi } from "vitest";
import { decidedWords, hoursSince, statusWords } from "@/features/measure/screens/overview";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

describe("hoursSince", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");

  it.each([
    ["2026-12-20T11:30:00.000Z", "0 hours"],
    ["2026-12-20T10:15:00.000Z", "1 hour"],
    ["2026-12-18T21:00:00.000Z", "39 hours"],
  ])("counts whole hours since %s", (at, words) => {
    expect(hoursSince(at, now)).toBe(words);
  });
});

describe("decidedWords", () => {
  it("speaks of none, one and several reports", () => {
    expect(decidedWords(0, 30)).toBe("No report that reached moderators was decided in the last 30 days.");
    expect(decidedWords(1, 30)).toBe("How fast moderators decided the 1 report that reached them and was closed.");
    expect(decidedWords(25, 30)).toBe("How fast moderators decided the 25 reports that reached them and were closed.");
  });
});

describe("statusWords", () => {
  const standing = (closedEvents: number, suspendedEvents: number) =>
    ({ day: "2026-12-20", upcomingEvents: 0, openEvents: 0, closedEvents, suspendedEvents }) as Parameters<
      typeof statusWords
    >[0];

  it.each([
    [0, 0, "There were no events at the end of Dec 20."],
    [1, 0, "The only event at the end of Dec 20. It isn’t suspended."],
    [1, 1, "The only event at the end of Dec 20. It is suspended."],
    [1569, 3, "All 1,569 events at the end of Dec 20, whatever their age. 3 of them suspended."],
  ])("speaks of %i events, %i of them suspended", (events, suspended, words) => {
    expect(statusWords(standing(events, suspended))).toBe(words);
  });
});
