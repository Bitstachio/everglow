import { byteScale, MOST_STEPS, type ValueFormat } from "@/components/charts/format";

export type Scale = { low: number; high: number; ticks: number[] };

/** The smallest of 1, 2, 2.5, 5, 10, 20 and so on that covers the span in five steps or fewer. */
const stepFor = (span: number, whole: boolean) => {
  const power = 10 ** Math.floor(Math.log10(span / MOST_STEPS));
  const step = [1, 2, 2.5, 5, 10].map((size) => size * power).find((size) => span / size <= MOST_STEPS)!;
  // There is no half of an account.
  return whole ? Math.max(1, Math.ceil(step)) : step;
};

type ScaleOptions = { up: number; down?: number; format?: ValueFormat };

/** An axis that starts at zero, has round numbers on it and just fits the largest value. */
export const scaleFor = ({ up, down = 0, format = "count" }: ScaleOptions): Scale => {
  // Round numbers of megabytes, not of bytes.
  const unit = format === "bytes" ? byteScale(Math.max(up, down)).size : 1;
  // A chart full of zeros still needs an axis.
  const smallest = { count: 4, decimal: 1, percent: 0.04, bytes: 1, milliseconds: 100, duration: 60 }[format];
  const top = up === 0 && down === 0 ? smallest : up / unit;
  const step = stepFor(top + down / unit, format === "count");

  // The tiny nudge keeps 0.3 / 0.1, which computers make 2.9999…, from adding or losing a step.
  const stepsUp = Math.ceil(top / step - 1e-9);
  const stepsDown = Math.ceil(down / unit / step - 1e-9);
  const ticks = Array.from({ length: stepsUp + stepsDown + 1 }, (_, i) => (i - stepsDown) * step * unit);
  return { low: ticks[0]!, high: ticks.at(-1)!, ticks };
};

/** The labels under the plot, with the space above them. */
const AXIS = 28;
/** One line of the legend, with the space under it. */
const LEGEND = 34;

/** Of a whole chart, plot, axis and legend. A longer legend or a note about gaps takes its room from the plot. */
export const chartHeight = (plot: number, hasLegend: boolean) => plot + AXIS + (hasLegend ? LEGEND : 0);

/** How far up the plot a value sits, in percent. */
export const heightOf = (value: number, { low, high }: Scale) => ((value - low) / (high - low)) * 100;

/** Shows every label, or every 2nd, 3rd, 7th and so on, so that no more than `most` are left. */
export const labelEvery = (count: number, most: number) =>
  [1, 2, 3, 4, 6, 7, 10, 14, 15, 30].find((every) => Math.ceil(count / every) <= most) ?? Math.ceil(count / most);
