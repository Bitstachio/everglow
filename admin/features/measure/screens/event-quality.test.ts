import { describe, expect, it, vi } from "vitest";
import { arrivalWords, compareInvites } from "@/features/measure/screens/event-quality";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

describe("compareInvites", () => {
  it.each([
    [
      { galleries: 96, live: 68 },
      { galleries: 34, live: 8 },
      "Events with an early first guest came alive 3 times as often as those with a late one, or none.",
      true,
    ],
    [
      { galleries: 96, live: 48 },
      { galleries: 34, live: 17 },
      "Events with an early first guest came alive about as often as those with a late one, or none.",
      false,
    ],
    [
      { galleries: 100, live: 25 },
      { galleries: 40, live: 20 },
      "Events with an early first guest came alive 0.5 times as often as those with a late one, or none.",
      false,
    ],
    [
      { galleries: 96, live: 48 },
      { galleries: 34, live: 0 },
      "None of the events with a late first guest, or without one, did.",
      true,
    ],
    [
      { galleries: 96, live: 0 },
      { galleries: 34, live: 8 },
      "None of the events with an early first guest did.",
      false,
    ],
    [{ galleries: 3, live: 3 }, { galleries: 34, live: 8 }, "There are too few events to compare the rows.", false],
  ])("compares %o with %o", (early, late, words, isEarlyHigher) => {
    expect(compareInvites(early, late)).toEqual({ words, isEarlyHigher });
  });
});

describe("arrivalWords", () => {
  it("says when most photos are in, and until when a reminder makes sense", () => {
    expect(arrivalWords([460, 210, 90, 60, 40, 30, 30, 20, 60], 40)).toEqual({
      howToRead: "67% arrive in the first 2 days, and 92% by day 7.",
      whatToDo: "Send any reminder by day 7. Only 8% of the photos arrive later.",
    });
    expect(arrivalWords([400, 200, 400, 0], 40).whatToDo).toBe("Send any reminder by day 3. No photos arrive later.");
  });

  it("gives no advice from a few photos or a few galleries", () => {
    expect(arrivalWords([4, 0, 3, 0], 40).whatToDo).toBeUndefined();
    expect(arrivalWords([460, 210, 90, 60, 40, 30, 30, 20, 60], 1).whatToDo).toBeUndefined();
  });

  it.each([
    [[600, 260, 140], "86% arrive in the first 2 days, and 14% on the last one."],
    [[600, 0, 0], "100% arrive on the first day."],
    [[500, 460, 40], "96% arrive in the first 2 days."],
    [[600, 400], "60% arrive on the first day, and the rest on the second."],
    [[600], "The gallery is open for one day, so everything arrives on it."],
  ])("never promises what a gallery of %j can’t have", (byDay, howToRead) => {
    expect(arrivalWords(byDay, 40)).toEqual({ howToRead });
  });
});
