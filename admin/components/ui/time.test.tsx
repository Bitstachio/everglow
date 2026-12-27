import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime, DeadlineTitle, EndTime, TimeAgo, TimeLeft } from "@/components/ui/time";
import { HOUR, MINUTE } from "@/lib/time";

const now = Date.parse("2026-12-18T19:12:00Z");
const after = (ms: number) => new Date(now + ms).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TimeLeft", () => {
  it("keeps counting while the page stays open", () => {
    render(<TimeLeft at={after(HOUR + 30 * MINUTE)} now={now} overdue="Overdue" />);
    expect(screen.getByText("1h")).toBeDefined();
    act(() => vi.advanceTimersByTime(45 * MINUTE));
    expect(screen.getByText("45 min")).toBeDefined();
    expect(screen.queryByText("Overdue")).toBeNull();
    act(() => vi.advanceTimersByTime(HOUR));
    expect(screen.getByText("15 min over").className).toContain("text-red-900");
    expect(screen.getByText("Overdue")).toBeDefined();
  });

  it.each([
    [9 * HOUR, false, ""],
    [9 * HOUR, true, "text-red-900"],
    [3 * HOUR, false, "text-amber-900"],
  ])("with %i ms left and urgent %s has the color %s", (ms, urgent, color) => {
    const { container } = render(<TimeLeft at={after(ms)} now={now} overdue="Overdue" urgent={urgent} />);
    expect(/text-\w+-900/.exec(container.innerHTML)?.[0] ?? "").toBe(color);
  });
});

describe("DeadlineTitle", () => {
  it.each([
    [9 * HOUR, "9h Left"],
    [-3 * HOUR, "3h Past Legal Limit"],
    [-1, "Just Past Legal Limit"],
  ])("with %i ms left says %s", (ms, text) => {
    render(<DeadlineTitle at={after(ms)} now={now} overdue="Past Legal Limit" />);
    expect(screen.getByRole("time").textContent).toBe(text);
  });
});

describe("TimeAgo", () => {
  it("counts from the server's time, whatever this computer's clock says", () => {
    vi.setSystemTime(0);
    render(<TimeAgo at={after(-39 * HOUR)} now={now} />);
    expect(screen.getByText("39h ago")).toBeDefined();
  });
});

describe("DateTime", () => {
  it("says UTC until it knows the reader's time zone", () => {
    expect(renderToString(<DateTime at="2026-12-19T10:12:00.000Z" />)).toContain("Dec 19, 2026, 10:12 AM UTC");
    render(<DateTime at="2026-12-19T10:12:00.000Z" />);
    expect(screen.getByRole("time").textContent).not.toContain("UTC");
  });
});

describe("EndTime", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["the whole day for whoever picked it", "America/Toronto", "2027-02-11T04:59:59.999Z", "Feb 10, 2027"],
    ["the time further west", "America/Los_Angeles", "2027-02-11T04:59:59.999Z", "Feb 10, 2027, 8:59 PM"],
    ["and further east", "Asia/Kolkata", "2027-02-11T04:59:59.999Z", "Feb 11, 2027, 10:29 AM"],
    ["and for an end that nobody picked", "America/Toronto", "2027-12-23T02:00:00.000Z", "Dec 22, 2027, 9:00 PM"],
  ])("says %s", (_name, zone, at, text) => {
    vi.stubEnv("TZ", zone);
    expect(renderToString(<EndTime at={at} />)).toContain("UTC");
    render(<EndTime at={at} />);
    expect(screen.getByRole("time").textContent).toBe(text);
  });
});
