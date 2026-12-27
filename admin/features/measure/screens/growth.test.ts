import { describe, expect, it, vi } from "vitest";
import { invitedWords, inviteTrend, progressWords } from "@/features/measure/screens/growth";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

/** Three equal parts of 28 days, with this many invited of ten new accounts a day. */
const daysWith = (first: number, last: number) =>
  Array.from({ length: 84 }, (_, index) => {
    const invited = index < 28 ? first : index >= 56 ? last : 5;
    return { day: "2026-12-01", invited, created: 1, neither: 9 - invited };
  });

describe("inviteTrend", () => {
  it.each([
    [5, 7, "The share went from 50% in the first 4 weeks to 70% in the last 4."],
    [7, 5, "The share went from 70% in the first 4 weeks to 50% in the last 4."],
    [6, 6, "The share was 60% in the first 4 weeks and in the last 4."],
  ])("reads %i then %i of 10", (first, last, words) => {
    expect(inviteTrend(daysWith(first, last))).toBe(words);
  });

  it("says nothing from a handful of people", () => {
    const few = daysWith(5, 7).map((day, index) =>
      index % 28 === 0 ? day : { ...day, invited: 0, created: 0, neither: 0 },
    );
    expect(inviteTrend(few)).toBe("");
  });
});

describe("the sentences about new accounts", () => {
  it("speak of one account and of several", () => {
    expect(invitedWords({ invited: 1, accounts: 3 })).toBe("1 of the 3 who joined in the last 12 weeks was invited.");
    expect(invitedWords({ invited: 2, accounts: 3 })).toBe("2 of the 3 who joined in the last 12 weeks were invited.");
    expect(progressWords(1, 7)).toBe("How far the 1 account made in the last 7 days has come.");
    expect(progressWords(40, 7)).toBe("How far the 40 accounts made in the last 7 days have come.");
  });
});
