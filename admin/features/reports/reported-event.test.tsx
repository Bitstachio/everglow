import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReportedEvent } from "@/features/reports/reported-event";

afterEach(cleanup);

it("leads to the event, and says so when it is gone", () => {
  const { container, rerender } = render(<ReportedEvent report={{ eventId: "e1", eventTitle: "Lake weekend" }} />);
  expect(screen.getByRole("link", { name: "Lake weekend" }).getAttribute("href")).toBe("/events/e1");
  rerender(<ReportedEvent report={{ eventId: null, eventTitle: "Lake weekend" }} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(container.textContent).toBe("Lake weekend (deleted)");
});
