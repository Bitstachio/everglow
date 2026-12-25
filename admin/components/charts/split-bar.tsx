import { type ChartColor, chartColor } from "@/components/charts/chart-colors";
import { formatValue } from "@/components/charts/format";

type Part = { label: string; value: number; color: ChartColor };

/** One whole and its parts, with the numbers in the list under it. The parts must add up: nothing may count twice. */
export const SplitBar = ({ parts }: { parts: Part[] }) => (
  <div className="flex flex-col gap-4">
    <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-gray-100">
      {parts
        .filter(({ value }) => value > 0)
        .map(({ label, value, color }) => (
          <span
            key={label}
            className="min-w-1 keeps-color"
            style={{ flex: `${value} 1 0`, background: chartColor(color) }}
          />
        ))}
    </div>
    <ul className="flex flex-col gap-2.5">
      {parts.map(({ label, value, color }) => (
        <li key={label} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="size-2 rounded-[2px] keeps-color"
            style={{ background: chartColor(color) }}
          />
          <span className="flex-1">{label}</span>
          <span className="tabular-nums">{formatValue(value)}</span>
        </li>
      ))}
    </ul>
  </div>
);
