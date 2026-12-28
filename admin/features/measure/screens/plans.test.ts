import { describe, expect, it, vi } from "vitest";
import { favoriteWords, pickedWords } from "@/features/measure/screens/plans";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

describe("pickedWords", () => {
  it("speaks of one event and of several", () => {
    expect(pickedWords(1, 30)).toBe("What hosts picked for the 1 event created in the last 30 days that still exists.");
    expect(pickedWords(12, 30)).toBe(
      "What hosts picked for the 12 events created in the last 30 days that still exist.",
    );
  });
});

describe("favoriteWords", () => {
  it("names every length that was picked the most", () => {
    const picked = (...events: number[]) => [3, 7, null].map((days, index) => ({ days, events: events[index]! }));
    expect(favoriteWords(picked(2, 14, 0))).toBe("7 days is the most common choice.");
    expect(favoriteWords(picked(0, 0, 1))).toBe("Never closing is the most common choice.");
    expect(favoriteWords(picked(14, 2, 14))).toBe("3 days and never closing are the most common choices.");
    expect(favoriteWords(picked(4, 4, 4))).toBe("3 days, 7 days and never closing are the most common choices.");
  });
});
