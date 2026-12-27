import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartTable } from "@/components/charts/chart-table";
import { ColumnChart } from "@/components/charts/column-chart";
import { LineChart } from "@/components/charts/line-chart";
import type { Point, Series } from "@/components/charts/points";

afterEach(cleanup);

const series: Series[] = [{ key: "n", name: "New accounts", color: "blue" }];
const day = (name: string, n: number | null, state?: Point["state"]): Point => ({
  label: name,
  name,
  values: { n },
  state,
});
const points = [
  day("Dec 1", null, "before"),
  day("Dec 2", 12),
  day("Dec 3", 0),
  day("Dec 4", null, "missing"),
  day("Dec 5", 9, "late"),
];

const reading = () => screen.getByRole("slider").getAttribute("aria-valuetext");

describe("ColumnChart", () => {
  it("reads each day to a keyboard and a screen reader, and says why one has no number", () => {
    render(<ColumnChart label="New accounts" points={points} series={series} />);
    const read = (position: number) => {
      fireEvent.change(screen.getByRole("slider"), { target: { value: String(position) } });
      return reading();
    };
    expect(reading()).toBe("Dec 5: New accounts 9. Counted later, so it can be a little low");
    expect(read(0)).toBe("Dec 1: Before counting started");
    expect(read(1)).toBe("Dec 2: New accounts 12");
    expect(read(2)).toBe("Dec 3: New accounts 0");
    expect(read(3)).toBe("Dec 4: Not counted");
  });

  it("draws a zero, a missing day and the time before counting differently", () => {
    const { container } = render(<ColumnChart label="New accounts" points={points} series={series} />);
    expect(container.querySelectorAll("[data-zero]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-state=missing]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-state=before]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-state=late]")).toHaveLength(1);
  });

  it("explains only the marks it has", () => {
    render(<ColumnChart label="New accounts" points={points.slice(1, 4)} series={series} />);
    expect(screen.getByText("Not counted")).toBeDefined();
    expect(screen.queryByText("Before counting started")).toBeNull();
  });

  it("adds up stacked parts", () => {
    const parts: Series[] = [
      { key: "a", name: "Invited", color: "blue" },
      { key: "b", name: "On their own", color: "orange" },
    ];
    const week = { label: "Dec 1", name: "Week of Dec 1", values: { a: 12, b: 7 } };
    render(<ColumnChart label="New accounts" points={[week]} series={parts} />);
    expect(reading()).toBe("Week of Dec 1: Invited 12, On their own 7, Total 19");
  });

  it("fills a column of shares to its full height", () => {
    const { container } = render(
      <ColumnChart label="Photos" points={[day("Day 1", 0.46)]} series={series} format="percent" />,
    );
    const part = container.querySelector<HTMLElement>(".min-h-0\\.5")!;
    expect(part.style.flexGrow).toBe("1");
    expect(part.parentElement!.style.height).toContain("92%");
  });

  it("shows the tooltip on focus and hides it after", () => {
    render(<ColumnChart label="New accounts" points={points} series={series} />);
    fireEvent.focus(screen.getByRole("slider"));
    expect(screen.getByText("New accounts")).toBeDefined();
    fireEvent.blur(screen.getByRole("slider"));
    expect(screen.queryByText("New accounts")).toBeNull();
  });

  it("still works after a shorter range arrives", () => {
    const { rerender } = render(<ColumnChart label="New accounts" points={points} series={series} />);
    rerender(<ColumnChart label="New accounts" points={points.slice(0, 2)} series={series} />);
    expect(reading()).toBe("Dec 2: New accounts 12");
  });

  it("keeps its tooltip on a spot that exists when a shorter range arrives under the pointer", () => {
    const { container, rerender } = render(<ColumnChart label="New accounts" points={points} series={series} />);
    const plot = container.querySelector<HTMLElement>(".touch-pan-y")!;
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.pointerMove(plot, { clientX: 90 });
    expect(container.querySelector(".shadow-card")?.textContent).toContain("Dec 5");
    rerender(<ColumnChart label="New accounts" points={points.slice(0, 2)} series={series} />);
    expect(container.querySelector(".shadow-card")?.textContent).toContain("Dec 2");
  });
});

describe("LineChart", () => {
  it("breaks at a day without a number instead of crossing it", () => {
    const broken = [day("Dec 1", 5), day("Dec 2", 6), day("Dec 3", null, "missing"), day("Dec 4", 8), day("Dec 5", 9)];
    const { container } = render(<LineChart label="Accounts" points={broken} series={series} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
  });

  it("shows a single day as a dot with its number", () => {
    const { container } = render(<LineChart label="Accounts" points={[day("Dec 1", 5)]} series={series} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(0);
    expect(screen.getAllByText("5").length).toBeGreaterThan(0);
  });
});

describe("ChartCard", () => {
  it("switches between the chart and the same numbers as a table", () => {
    render(
      <ChartCard
        title="New Accounts per Day"
        description="21 so far."
        table={<ChartTable label="New accounts" step="Day" points={points} series={series} />}
      >
        <ColumnChart label="New accounts" points={points} series={series} />
      </ChartCard>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View as Table" }));
    expect(screen.queryByRole("slider")).toBeNull();
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "Dec 5Counted later, so it can be a little low9",
      "Dec 4Not counted—No number",
      "Dec 30",
      "Dec 212",
      "Dec 1Before counting started—No number",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "View as Chart" }));
    expect(screen.getByRole("slider")).toBeDefined();
  });
});
