import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PartialReportPage } from "@/features/reports/partial-report";
import { ReportTable } from "@/features/reports/report-table";
import { readView } from "@/features/reports/report-view";
import type { PartialReport } from "@/lib/api/reports";
import { sampleReport } from "@/testing/sample-report";

afterEach(cleanup);

const { id, eventId, eventTitle, createdAt, dueAt, removalDueAt } = sampleReport();
const partial: PartialReport = {
  isPartial: true,
  id: "7c1e0000-0000-4000-8000-000000000002",
  eventId,
  eventTitle,
  status: "OPEN",
  queue: "PLATFORM",
  createdAt,
  dueAt,
  removalDueAt,
  resolvedAt: null,
};

const showRow = async (changes: Partial<PartialReport> = {}, tab = "platform") => {
  const reports = Promise.resolve({
    items: [sampleReport(), { ...partial, ...changes }],
    aboutCaller: [],
    nextCursor: null,
  });
  render(await ReportTable({ reports, view: readView({ tab }), staffId: "someone-else" }));
  return screen.getAllByRole("row").at(-1)!.textContent;
};

describe("a report that this dashboard can't read all of", () => {
  it("stands in the list with its deadline and a link, next to the others", async () => {
    const row = await showRow();
    expect(row).toContain("Can’t Be Read Fully");
    expect(row).toContain("probably needs an update");
    expect(row).toContain("Past Legal Limit");
    expect(screen.getByRole("link", { name: "Report 7c1e0000" }).getAttribute("href")).toBe(`/reports/${partial.id}`);
    expect(screen.getByRole("link", { name: "Photo by @petra.lund" }).getAttribute("href")).toBe(`/reports/${id}`);
  });

  it("says what can't be read, instead of leaving it out", async () => {
    const row = await showRow({ eventTitle: undefined, createdAt: undefined, dueAt: undefined });
    expect(row?.match(/Can’t be read/g)).toHaveLength(3);
  });

  it("says when and how it closed, when that is known", async () => {
    expect(await showRow({ status: "DISMISSED", resolvedAt: createdAt }, "closed")).toContain("Dismissed");
    cleanup();
    expect(await showRow({ status: "UNKNOWN", resolvedAt: createdAt }, "closed")).toContain("Can’t be read");
  });

  it("opens to its deadline and its ID, and to nothing that decides it", () => {
    render(<PartialReportPage report={partial} now={Date.parse(createdAt)} />);
    expect(screen.getByText(/ Left$/)).toBeDefined();
    expect(screen.getByRole("heading", { name: "This Report Can’t Be Decided Here Yet" })).toBeDefined();
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Copy Report ID",
    ]);
  });

  it("says what still works when an open one can't wait", () => {
    render(<PartialReportPage report={partial} now={0} />);
    expect(screen.getByText(/suspend the event/)).toBeDefined();
    cleanup();
    render(<PartialReportPage report={{ ...partial, status: "DISMISSED" }} now={0} />);
    expect(screen.queryByText(/suspend the event/)).toBeNull();
  });

  it("warns about a deadline that can't be read, and not about one that isn't there", () => {
    render(<PartialReportPage report={{ ...partial, dueAt: undefined }} now={0} />);
    expect(screen.getByText(/may have a deadline/)).toBeDefined();
    cleanup();
    render(<PartialReportPage report={{ ...partial, dueAt: null }} now={0} />);
    expect(screen.queryByText(/deadline/)).toBeNull();
  });
});
