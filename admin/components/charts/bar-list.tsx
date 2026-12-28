import { chartColor } from "@/components/charts/chart-colors";
import { formatValue, type ValueFormat } from "@/components/charts/format";

export type Bar = {
  label: string;
  /** Null when nobody knows, which is not the same as 0. */
  value: number | null;
  /** In the place of the plain number, such as "71% of 96". */
  shown?: string;
};

type BarListProps = {
  bars: Bar[];
  /** What a full bar stands for. The largest value, unless the bars are shares of something. */
  full?: number;
  format?: ValueFormat;
};

/**
 * Amounts side by side, each with its number, so it needs no tooltip and no table. Largest first, unless the rows have
 * an order of their own, such as sizes.
 */
export const BarList = ({ bars, full, format = "count" }: BarListProps) => {
  const most = full ?? Math.max(...bars.map(({ value }) => value ?? 0));

  return (
    <ul className="grid grid-cols-[minmax(0,auto)_minmax(40px,1fr)_auto] gap-x-3 gap-y-3">
      {bars.map(({ label, value, shown }) => (
        <li key={label} className="col-span-3 grid grid-cols-subgrid items-center">
          <span className="min-w-30">{label}</span>
          <span aria-hidden="true" className="h-3">
            {value !== null && value > 0 && (
              <span
                className="block h-full min-w-0.5 rounded-r-sm keeps-color"
                style={{ width: `${(value / most) * 100}%`, background: chartColor("blue") }}
              />
            )}
          </span>
          <span className="min-w-16 text-right tabular-nums">
            {value === null ? "Not counted" : (shown ?? formatValue(value, format))}
          </span>
        </li>
      ))}
    </ul>
  );
};
