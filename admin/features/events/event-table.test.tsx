import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventTable } from "@/features/events/event-table";
import { readView } from "@/features/events/event-view";
import type { EventListItem } from "@/lib/api/events";
import { sampleEvent } from "@/testing/sample-event";

const show = async (items: EventListItem[], address = {}) =>
  render(await EventTable({ events: Promise.resolve({ items, nextCursor: null }), view: readView(address) }));

const cells = () => screen.getAllByRole("cell").map(({ textContent }) => textContent);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-18T12:00:00.000Z") });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("EventTable", () => {
  it("shows how full an event is and when its gallery closes", async () => {
    await show([sampleEvent()]);
    expect(cells()).toEqual(["Open", "28 of 30", "2.4 of 3 GB", "1", "in 7 days"]);
  });

  it("shows a suspended event's gallery too, and does without limits, an end or an organizer", async () => {
    await show([
      sampleEvent({
        status: "SUSPENDED",
        limits: { members: null, storageBytes: null },
        galleryClosesAt: null,
        organizer: null,
      }),
    ]);
    expect(cells()).toEqual(["SuspendedOpen", "28", "2.4 GB", "1", "Never"]);
    expect(screen.getByRole("rowheader").textContent).toBe("Lake weekendNo organizer");
  });

  it.each([
    ["UPCOMING", "Opens Dec 12, 2026"],
    ["CLOSED", "Dec 25, 2026"],
  ] as const)("says for a gallery that is %s: %s", async (galleryState, text) => {
    await show([sampleEvent({ galleryState })]);
    expect(cells().at(-1)).toBe(text);
  });

  it("offers a way out when nothing matches", async () => {
    await show([], { gallery: "open" });
    expect(screen.getByRole("link", { name: "Clear Filters" }).getAttribute("href")).toBe("/events");
  });
});
