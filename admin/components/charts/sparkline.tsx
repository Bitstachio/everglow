import { chartColor } from "@/components/charts/chart-colors";
import { formatValue, type ValueFormat } from "@/components/charts/format";

type SparklineProps = {
  /** Oldest first. Null for a step that has no number, which leaves a gap. */
  values: (number | null)[];
  format?: ValueFormat;
};

/**
 * Only the direction of a number, small enough for a table row. It has no axis and doesn't start at zero, so the number
 * itself has to stand next to it.
 */
export const Sparkline = ({ values, format }: SparklineProps) => {
  const known = values.flatMap((value, index) => (value === null ? [] : [{ value, index }]));
  if (known.length < 3) return <span className="text-[13px] text-gray-900">Too few numbers</span>;

  const low = Math.min(...known.map(({ value }) => value));
  const span = Math.max(...known.map(({ value }) => value)) - low;
  const xOf = (index: number) => (index / (values.length - 1)) * 100;
  // A number that never moved is a line through the middle.
  const yOf = (value: number) => (span === 0 ? 50 : 100 - ((value - low) / span) * 100);
  const [first, last] = [known[0]!, known.at(-1)!];
  const path = known
    .map(({ value, index }, at) => `${known[at - 1]?.index === index - 1 ? "L" : "M"}${xOf(index)} ${yOf(value)}`)
    .join("");

  return (
    <span className="relative block h-6 w-30">
      <span className="sr-only">
        From {formatValue(first.value, format)} to {formatValue(last.value, format)}
      </span>
      {/* Room around the plot, so the dot and the line's own width are never cut off. */}
      <span aria-hidden="true" className="absolute inset-1">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
          <path
            d={path}
            fill="none"
            className="stroke-gray-900"
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute size-1.5 -translate-1/2 rounded-full keeps-color"
          style={{ left: `${xOf(last.index)}%`, top: `${yOf(last.value)}%`, background: chartColor("blue") }}
        />
      </span>
    </span>
  );
};
