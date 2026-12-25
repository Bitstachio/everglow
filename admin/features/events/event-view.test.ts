import { describe, expect, it } from "vitest";
import { readView, viewFilters, viewHref } from "@/features/events/event-view";

const read = (address: string) =>
  readView(Object.fromEntries(new URL(address, "https://example.com").searchParams.entries()));

describe("the address of a view", () => {
  it.each([
    ["/events", {}],
    [
      "/events?q=lake+weekend&status=under-review&gallery=open&page=2&after=abc%3D",
      { q: "lake weekend", status: "UNDER_REVIEW", galleryState: "OPEN", cursor: "abc=" },
    ],
  ])("%s asks the API for that, and leads back to itself", (address, filters) => {
    expect(viewFilters(read(address))).toEqual(filters);
    expect(viewHref(read(address))).toBe(address);
  });

  it("ignores what it doesn't know", () => {
    expect(read("/events?q=&status=gone&gallery=half")).toEqual(read("/events"));
  });

  it("doesn't ask for what no event can match", () => {
    expect(viewFilters(read(`/events?q=${"x".repeat(101)}`))).toBeNull();
  });
});
