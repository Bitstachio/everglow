import { describe, expect, it, vi } from "vitest";
import type { EventNumbers } from "@/features/measure/api";
import { aliveInsight, loopOf } from "@/features/measure/screens/big-picture";

vi.mock("next/navigation", () => ({ useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

const total = (value: number | null) => ({ value, previous: null });

describe("aliveInsight", () => {
  const events = (closed: number | null, live: number | null, hadGuest: number) =>
    ({
      totals: { closed: total(closed), live: total(live), guests: total(0) },
      steps: { closed: closed ?? 0, hadGuest, fiveOrMoreMembers: 0, fiveOrMoreMembersAndLive: 0 },
      liveContributors: 3,
      range: { collectedFrom: null, to: "2026-12-20" },
    }) as EventNumbers;

  it("says how many came alive, and whether the others had a guest", () => {
    expect(aliveInsight(events(204, 112, 187))).toEqual({
      title: "112 of 204 events came alive",
      text: "At least 3 people added a photo. Of the other 92, 75 had a guest and 17 never did.",
    });
    expect(aliveInsight(events(2, 2, 2)).text).toBe("At least 3 people added a photo.");
  });

  it("speaks of one event, and of one other", () => {
    expect(aliveInsight(events(1, 1, 1)).title).toBe("1 of 1 event came alive");
    expect(aliveInsight(events(2, 1, 2)).text).toBe("At least 3 people added a photo. The other one had a guest.");
    expect(aliveInsight(events(2, 1, 1)).text).toBe(
      "At least 3 people added a photo. The other one never had a guest.",
    );
  });

  it("tells nothing counted from nothing closed", () => {
    expect(aliveInsight(events(null, null, 0)).text).toBe("Nothing counted yet.");
    expect(aliveInsight(events(0, 0, 0)).text).toBe("No gallery closed in these days.");
  });
});

describe("loopOf", () => {
  const day = (name: string, newEvents: number | null) => ({
    day: name,
    status: newEvents === null ? ("MISSING" as const) : ("COUNTED" as const),
    newAccounts: newEvents,
    newEvents,
    joins: newEvents,
    photosAdded: newEvents,
  });
  const totals = { newAccounts: total(9), newEvents: total(5), joins: total(40), photosAdded: total(9) };
  const growth = {
    days: [
      { day: "2026-12-18", invited: 7, created: 0, neither: 0 },
      { day: "2026-12-19", invited: 4, created: 0, neither: 0 },
      { day: "2026-12-20", invited: 6, created: 0, neither: 0 },
    ],
  };

  it("takes all three numbers from the same days", () => {
    const days = [day("2026-12-18", null), day("2026-12-19", 2), day("2026-12-20", 3)];
    expect(loopOf({ totals, days }, growth)).toEqual({ events: 5, joins: 40, invited: 10 });
  });

  it("has nothing to say before anything was counted", () => {
    const none = { ...totals, newEvents: total(null), joins: total(null) };
    expect(loopOf({ totals: none, days: [day("2026-12-18", null)] }, growth)).toBeNull();
  });
});
