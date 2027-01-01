import { describe, expect, it } from "vitest";
import { deletionOf, describePerson, pictureRemovalOf, suspensionOf } from "@/features/accounts/account-changes";
import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { sampleOpenAccount } from "@/testing/sample-account";

const { events } = sampleOpenAccount();
const [own] = events.items;
const says = (items: typeof events.items, nextCursor: string | null = null) =>
  suspensionOf(sampleOpenAccount({ events: { items, nextCursor } })).join(" ");

describe("describePerson", () => {
  it.each([
    [{}, "Petra Lund (@petra.lund)"],
    [{ name: null }, "@petra.lund"],
    [{ name: null, username: null }, "An account that hasn’t finished signing up"],
  ])("names whoever it is as well as it can", (changes, expected) => {
    expect(describePerson(sampleOpenAccount(changes))).toBe(expected);
  });
});

describe("pictureRemovalOf", () => {
  it("says which pictures not to remove here, whether or not a report is open", () => {
    const { reportsReceived } = sampleOpenAccount();
    for (const open of [0, 1]) {
      const { warnings } = pictureRemovalOf(sampleOpenAccount({ reportsReceived: { ...reportsReceived, open } }));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.text).toMatch(/child at risk or an intimate image.*Decide the report.*suspend the account/);
    }
  });

  it("asks for the username, or for the action without one", () => {
    expect(pictureRemovalOf(sampleOpenAccount()).finalWord).toBe("petra.lund");
    expect(pictureRemovalOf(sampleOpenAccount({ username: null })).finalWord).toBe("Remove Picture");
  });
});

describe("suspensionOf", () => {
  it("counts the events that may be suspended too", () => {
    expect(says(events.items)).toContain("They organize 1 event.");
    expect(says([own!, { ...own!, eventId: "2" }])).toContain("They organize 2 events.");
  });

  it("says nothing about events when there are none to suspend", () => {
    expect(says([])).not.toMatch(/organize|nobody else/);
    expect(says([{ ...own!, status: "SUSPENDED" }])).not.toMatch(/organize|nobody else/);
  });

  it("says what becomes of an event that nobody is in any more", () => {
    expect(suspensionOf(sampleOpenAccount())).toContain(EMPTY_EVENT_GOES);
  });

  it("doesn't count when the page has only some of their events", () => {
    expect(says(events.items, "next")).toContain("Events that nobody else can run are suspended too");
  });
});

describe("deletionOf", () => {
  const saysOf = (items: typeof events.items, nextCursor: string | null = null) =>
    deletionOf(sampleOpenAccount({ events: { items, nextCursor } })).join(" ");

  it("says what becomes of their events, unless they organize none", () => {
    const text = "longest-standing member";
    expect(saysOf(events.items)).toContain(text);
    expect(saysOf([{ ...own!, status: "SUSPENDED" }])).toContain(text);
    expect(saysOf([], "next")).toContain(text);
    expect(saysOf([{ ...own!, accessLevel: "VIEWER" }])).not.toMatch(/event/i);
  });
});
