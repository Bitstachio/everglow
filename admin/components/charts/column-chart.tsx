import { chartColor } from "@/components/charts/chart-colors";
import { ChartFrame } from "@/components/charts/chart-frame";
import type { ValueFormat } from "@/components/charts/format";
import { Legend } from "@/components/charts/legend";
import { largestOf, type Point, type Series, sumOf, valueOf } from "@/components/charts/points";
import { chartHeight, heightOf, type Scale, scaleFor } from "@/components/charts/scale";
import { StateKey } from "@/components/charts/state-key";

type ColumnChartProps = {
  /** What the chart shows, for a screen reader. */
  label: string;
  points: Point[];
  /** From the bottom up. More than one stacks, so they must be parts of one whole. */
  series: Series[];
  format?: ValueFormat;
  /** Of the plot, in pixels, as long as the legend and the note about gaps fit in one line. */
  height?: number;
};

/** An amount for each day, week or step. */
export const ColumnChart = ({ label, points, series, format = "count", height = 180 }: ColumnChartProps) => {
  const above = series.filter((one) => !one.isBelow);
  const below = series.filter((one) => one.isBelow);
  const scale = scaleFor({
    up: largestOf(points, (point) => sumOf(point, above)),
    down: largestOf(points, (point) => sumOf(point, below)),
    format,
  });

  return (
    <div className="flex flex-col gap-4" style={{ minHeight: chartHeight(height, series.length > 1) }}>
      {series.length > 1 && <Legend series={series} />}
      <ChartFrame
        label={label}
        points={points}
        series={series}
        scale={scale}
        format={format}
        cursor="band"
        hasTotal={above.length > 1 && below.length === 0}
      >
        <div className="absolute inset-0 flex">
          {points.map((point) => (
            // The 2px between two columns that touch.
            <div key={point.name} className="flex min-w-0 flex-1 justify-center px-px">
              <div className={`relative w-full ${series.length > 1 ? "max-w-10" : "max-w-6"}`}>
                {sumOf(point, series) === 0 && (
                  // Counted, and there was nothing. A day without a number has no mark here at all.
                  <div
                    data-zero
                    className="absolute inset-x-0 h-0.5 bg-gray-500 keeps-color"
                    style={{ bottom: `${heightOf(0, scale)}%` }}
                  />
                )}
                <Stack point={point} series={above} scale={scale} />
                <Stack point={point} series={below} scale={scale} isBelow />
              </div>
            </div>
          ))}
        </div>
      </ChartFrame>
      <StateKey points={points} />
    </div>
  );
};

type StackProps = { point: Point; series: Series[]; scale: Scale; isBelow?: boolean };

const Stack = ({ point, series, scale, isBelow = false }: StackProps) => {
  const parts = series.filter((one) => valueOf(point, one));
  if (parts.length === 0) return null;

  const zero = heightOf(0, scale);
  const total = sumOf(point, parts)!;
  const height = heightOf(total, scale) - zero;

  return (
    <div
      className={`absolute inset-x-0 flex gap-0.5 overflow-hidden ${isBelow ? "flex-col rounded-b-sm border-t-2 border-background" : "flex-col-reverse rounded-t-sm"}`}
      style={{
        // One photo beside three thousand is still not nothing.
        height: `max(${height}%, ${parts.length * 4 - 2}px)`,
        ...(isBelow ? { top: `${100 - zero}%` } : { bottom: `${zero}%` }),
      }}
    >
      {parts.map((one) => (
        <div
          key={one.key}
          className="min-h-0.5 keeps-color"
          // As a share of the column: a grow factor under 1, such as a percentage, would leave part of it empty.
          style={{ flex: `${valueOf(point, one)! / total} 1 0`, background: chartColor(one.color) }}
        />
      ))}
    </div>
  );
};
