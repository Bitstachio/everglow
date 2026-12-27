import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportEvidence } from "@/features/reports/report-evidence";
import { sampleReport } from "@/testing/sample-report";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const now = Date.parse("2026-12-18T10:00:00.000Z");
const show = (...args: Parameters<typeof sampleReport>) =>
  render(<ReportEvidence report={sampleReport(...args)} now={now} />);
const button = (name: string) => screen.queryByRole("button", { name });

describe("ReportEvidence", () => {
  it("offers the photo of an open report", () => {
    show();
    expect(button("View Photo")).not.toBeNull();
  });

  it("offers a cover although the API says nothing about its file", () => {
    show({ targetType: "EVENT", evidence: { ...sampleReport().evidence!, contentType: null, sizeBytes: null } });
    expect(button("View Cover")).not.toBeNull();
  });

  it("leads to the event while it has a cover that nobody decided about", () => {
    const event = { targetType: "EVENT", eventHasAnotherCover: true } as const;
    show(event);
    expect(screen.getByText(/isn’t the reported one/)).toBeDefined();
    expect(screen.getByRole("link", { name: "View Event" }).getAttribute("href")).toBe(
      `/events/${sampleReport().eventId}`,
    );
    cleanup();
    show({ ...event, status: "ACTIONED", closedReason: "PHOTO_REMOVED" });
    expect(screen.getByRole("link", { name: "View Event" })).toBeDefined();
    for (const quiet of [
      { status: "DISMISSED", closedReason: "DISMISSED" } as const,
      { eventHasAnotherCover: false },
      { eventHasAnotherCover: null },
    ]) {
      cleanup();
      show({ ...event, ...quiet });
      expect(screen.queryByText(/isn’t the reported one/)).toBeNull();
    }
  });

  it("offers a closed report's photo only while it is held", () => {
    show({ status: "ACTIONED", holdUntil: "2026-12-18T09:00:00.000Z" });
    expect(button("View Photo")).toBeNull();
    cleanup();
    show({ status: "ACTIONED", holdUntil: "2026-12-19T09:00:00.000Z" });
    expect(button("View Photo")).not.toBeNull();
  });

  it("has no place for a member report", () => {
    expect(show({ targetType: "MEMBER" }).container.innerHTML).toBe("");
  });

  it("says before the click that a HEIC photo needs Safari", () => {
    show({ evidence: { ...sampleReport().evidence!, contentType: "image/heic" } });
    expect(screen.getByText(/only Safari can show/)).toBeDefined();
  });
});
