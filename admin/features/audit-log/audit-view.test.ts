import { describe, expect, it } from "vitest";
import { readView, viewFilters, viewHref } from "@/features/audit-log/audit-view";

const SAM = "a0000000-0000-4000-8000-000000000001";
const now = Date.parse("2026-12-18T19:12:00.000Z");
const read = (address: string) =>
  readView(Object.fromEntries(new URL(address, "https://example.com").searchParams.entries()));

describe("the address of a view", () => {
  it.each([
    ["/audit-log", {}],
    [`/audit-log?by=${SAM}`, { actorId: SAM }],
    [
      "/audit-log?action=event-suspended&since=week&page=2&after=abc%3D",
      { action: ["EVENT_SUSPENDED"], createdAfter: "2026-12-11T19:12:00.000Z", cursor: "abc=" },
    ],
  ])("%s asks the API for that, and leads back to itself", (address, filters) => {
    expect(viewFilters(read(address), now)).toEqual(filters);
    expect(viewHref(read(address))).toBe(address);
  });

  it("ignores what it doesn't know", () => {
    expect(read("/audit-log?by=sam&action=EVENT_SUSPENDED&since=ever")).toEqual(read("/audit-log"));
    expect(readView({ action: ["event-suspended", "event-deleted"] })).toEqual(read("/audit-log"));
  });
});
