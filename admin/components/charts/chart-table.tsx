import { formatValue, type ValueFormat } from "@/components/charts/format";
import { type Point, type Series, valueOf } from "@/components/charts/points";
import { stateNotes } from "@/components/charts/state-key";

type ChartTableProps = {
  /** What the table lists, for a screen reader. */
  label: string;
  /** Names the first column: "Day" or "Week". */
  step: string;
  points: Point[];
  series: Series[];
  format?: ValueFormat;
};

const heading =
  "sticky top-0 border-b border-gray-400 bg-background-subtle px-3 py-2 text-[13px] font-medium text-gray-900";
const cell = "border-b border-gray-400 px-3 py-2 font-normal group-last/row:border-b-0";

/** The same numbers as the chart, newest first, for reading them exactly or without seeing the chart. */
export const ChartTable = ({ label, step, points, series, format }: ChartTableProps) => (
  // Focusable, so the arrow keys can scroll it.
  <div
    role="region"
    aria-label={label}
    tabIndex={0}
    className="max-h-80 overflow-auto rounded-control ring-1 ring-gray-400 print:max-h-none print:overflow-visible"
  >
    <table className="w-full border-separate border-spacing-0">
      <thead>
        <tr>
          <th scope="col" className={`${heading} text-left`}>
            {step}
          </th>
          {series.map(({ key, name }) => (
            <th key={key} scope="col" className={`${heading} text-right`}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {points.toReversed().map((point) => (
          <tr key={point.name} className="group/row">
            <th scope="row" className={`${cell} text-left`}>
              {point.name}
              {point.state && <span className="block text-[13px] text-gray-900">{stateNotes[point.state]}</span>}
            </th>
            {series.map((one) => {
              const value = valueOf(point, one);
              return (
                <td key={one.key} className={`${cell} text-right tabular-nums`}>
                  {value === null ? <NoNumber /> : formatValue(value, format)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const NoNumber = () => (
  <>
    <span aria-hidden="true" className="text-gray-900">
      —
    </span>
    <span className="sr-only">No number</span>
  </>
);
