import { chartColor } from "@/components/charts/chart-colors";
import { ChartFrame } from "@/components/charts/chart-frame";
import { formatValue, type ValueFormat } from "@/components/charts/format";
import { Legend } from "@/components/charts/legend";
import { largestOf, type Point, type Series, valueOf } from "@/components/charts/points";
import { chartHeight, heightOf, type Scale, scaleFor } from "@/components/charts/scale";
import { StateKey } from "@/components/charts/state-key";

type LineChartProps = {
  /** What the chart shows, for a screen reader. */
  label: string;
  points: Point[];
  /** Three at most. Two lines can cross, and more than three can't be told apart. */
  series: Series[];
  format?: ValueFormat;
  /** Of the plot, in pixels, as long as the legend and the note about gaps fit in one line. */
  height?: number;
};

/** How something stood, or a rate, over time. For amounts per day use ColumnChart. */
export const LineChart = ({ label, points, series, format = "count", height = 200 }: LineChartProps) => {
  const scale = scaleFor({
    up: largestOf(points, (point) => Math.max(0, ...series.map((one) => valueOf(point, one) ?? 0))),
    format,
  });
  const lastNumber = series.length === 1 ? dotsOf(points, series[0]!).find(({ isLast }) => isLast) : undefined;

  return (
    <div className="flex flex-col gap-4" style={{ minHeight: chartHeight(height, series.length > 1) }}>
      {series.length > 1 && <Legend series={series} mark="line" />}
      {/* The room on the right is for the last number, which stands beside its dot. */}
      <div
        className="flex flex-1 flex-col"
        style={{ paddingRight: lastNumber && `${formatValue(lastNumber.value, format).length}ch` }}
      >
        <ChartFrame label={label} points={points} series={series} scale={scale} format={format} cursor="line">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            {series.map((one) =>
              stretchesOf(points, one).map((stretch) => (
                <Stretch
                  key={`${one.key}-${stretch[0]!.index}`}
                  stretch={stretch}
                  count={points.length}
                  scale={scale}
                  color={chartColor(one.color)}
                  // Under two lines the fills would mix into a third color.
                  isFilled={series.length === 1}
                />
              )),
            )}
          </svg>
          {series.map((one) =>
            dotsOf(points, one).map(({ index, value, isLast }) => (
              <span
                key={`${one.key}-${index}`}
                className="absolute"
                style={{ left: `${((index + 0.5) / points.length) * 100}%`, bottom: `${heightOf(value, scale)}%` }}
              >
                <span
                  className="absolute -bottom-1.5 -left-1.5 size-3 rounded-full border-2 border-background keeps-color"
                  style={{ background: chartColor(one.color) }}
                />
                {isLast && lastNumber && (
                  <span className="absolute -bottom-2.25 left-2 rounded-control bg-background px-0.5 text-[13px] leading-4.5 font-medium whitespace-nowrap">
                    {formatValue(value, format)}
                  </span>
                )}
              </span>
            )),
          )}
        </ChartFrame>
      </div>
      <StateKey points={points} />
    </div>
  );
};

type Spot = { index: number; value: number };

/** Unbroken runs of numbers. A line never crosses a day without one, because nobody knows what happened there. */
const stretchesOf = (points: Point[], series: Series) =>
  points.reduce<Spot[][]>((stretches, point, index) => {
    const value = valueOf(point, series);
    if (value === null) return stretches;
    const last = stretches.at(-1);
    if (last?.at(-1)!.index === index - 1) last!.push({ index, value });
    else stretches.push([{ index, value }]);
    return stretches;
  }, []);

/** The last number, and every one that stands alone: a line needs two. */
const dotsOf = (points: Point[], series: Series) => {
  const stretches = stretchesOf(points, series);
  const last = stretches.at(-1)?.at(-1);
  const alone = stretches.filter((stretch) => stretch.length === 1).map(([spot]) => spot!);
  return [...alone.filter((spot) => spot !== last), ...(last ? [last] : [])].map((spot) => ({
    ...spot,
    isLast: spot === last,
  }));
};

type StretchProps = { stretch: Spot[]; count: number; scale: Scale; color: string; isFilled: boolean };

const Stretch = ({ stretch, count, scale, color, isFilled }: StretchProps) => {
  if (stretch.length < 2) return null;
  const xOf = ({ index }: Spot) => ((index + 0.5) / count) * 100;
  const line = stretch.map((spot) => `${xOf(spot)},${100 - heightOf(spot.value, scale)}`).join(" ");

  return (
    <>
      {isFilled && (
        <polygon
          points={`${xOf(stretch[0]!)},100 ${line} ${xOf(stretch.at(-1)!)},100`}
          fill={color}
          fillOpacity="0.1"
        />
      )}
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
};
