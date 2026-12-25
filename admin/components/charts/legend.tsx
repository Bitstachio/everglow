import { chartColor } from "@/components/charts/chart-colors";
import type { Series } from "@/components/charts/points";

type LegendProps = {
  series: Pick<Series, "key" | "name" | "color">[];
  /** Like the marks it explains: blocks for columns, strokes for lines. */
  mark?: "block" | "line";
};

export const Legend = ({ series, mark = "block" }: LegendProps) => (
  <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] leading-4.5">
    {series.map(({ key, name, color }) => (
      <li key={key} className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`keeps-color ${mark === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-[2px]"}`}
          style={{ background: chartColor(color) }}
        />
        {name}
      </li>
    ))}
  </ul>
);
