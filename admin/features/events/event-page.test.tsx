import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EventCapacity } from "@/features/events/event-capacity";
import { EventMembers } from "@/features/events/event-members";
import { EventNotes } from "@/features/events/event-notes";
import { sampleOpenEvent } from "@/testing/sample-event";

afterEach(cleanup);

describe("EventNotes", () => {
  it.each([
    [{ platform: 1, organizers: 0 }, "Open Report: 1 for moderators.", "Review Report", ""],
    [{ platform: 2, organizers: 1 }, "Open Reports: 2 for moderators, 1 for its organizers.", "Review Reports", ""],
    [{ platform: 0, organizers: 1 }, "Open Report: 1 for the event’s organizers.", "Review Report", "tab=organizers&"],
  ])("leads to the reports that wait, %j", (openReports, text, button, tab) => {
    const event = sampleOpenEvent({ openReports });
    const { container } = render(<EventNotes event={event} />);
    expect(container.textContent).toBe(text + button);
    expect(screen.getByRole("link").getAttribute("href")).toBe(`/reports?${tab}event=${event.id}`);
  });

  it("says that another moderator decides, with every reason it can have", () => {
    const event = { ...sampleOpenEvent(), lossIfRestored: null, lossIfReviewEnds: null, lossIfSuspended: null };
    const { container } = render(<EventNotes event={event} />);
    expect(container.textContent).toBe(
      "Another Moderator Decides: You can’t change this event, because it is your own case: you organize it or used to, you filed one of its open reports, or a report about you in it wasn’t dismissed. Another moderator has to decide. If none can, whoever runs Everglow has to give someone else the role.",
    );
  });

  it("is empty when nothing is wrong", () => {
    const { container } = render(<EventNotes event={sampleOpenEvent()} />);
    expect(container.textContent).toBe("");
  });
});

it("says how full an event is, and when there is no limit", () => {
  const { container, rerender } = render(<EventCapacity event={sampleOpenEvent()} />);
  expect(container.textContent).toMatch(/Members28 of 30Storage2\.4 of 3 GB$/);
  rerender(<EventCapacity event={sampleOpenEvent({ limits: { members: null, storageBytes: null } })} />);
  expect(container.textContent).toMatch(/Members28, no limitStorage2\.4 GB, no limit$/);
});

it("marks only the members whose account isn't active, and leads to each", () => {
  const { members } = sampleOpenEvent();
  const [annika] = members.items;
  const suspended = { ...annika!, userId: "2", name: "Marco Bellini", suspendedAt: "2026-12-12T15:00:00.000Z" };
  render(<EventMembers event={sampleOpenEvent({ members: { items: [annika!, suspended], nextCursor: "abc" } })} />);
  expect(within(screen.getByRole("row", { name: /Annika/ })).queryByText(/Active|Suspended/)).toBeNull();
  expect(within(screen.getByRole("row", { name: /Marco/ })).getByText("Suspended")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Marco Bellini" }).getAttribute("href")).toBe("/accounts/2");
  expect(screen.getByRole("link", { name: "View All Members" })).toBeTruthy();
});
