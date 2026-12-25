import type { ChartColor } from "@/components/charts/chart-colors";

export type Series = {
  key: string;
  name: string;
  color: ChartColor;
  /** Hangs below the line, for what was lost against what was gained. Column charts only. */
  isBelow?: boolean;
};

/**
 * Why a number is missing, or not quite like the others:
 * - before: the app didn't count this yet
 * - missing: it should have been counted and wasn't
 * - late: counted afterwards, when some of it could already be gone, so it can be a little low
 * - partial: the period isn't over, or some of its days weren't counted
 */
export type PointState = "before" | "missing" | "late" | "partial";

/** One day, week or other step along the bottom of a chart. */
export type Point = {
  /** On the axis, such as "Nov 19". */
  label: string;
  /** In the tooltip and the table, such as "Thu, Nov 19". */
  name: string;
  /** By series key. Null means there is no number, which is never the same as 0. */
  values: Record<string, number | null>;
  state?: PointState;
};

export const valueOf = (point: Point, { key }: Series) => point.values[key] ?? null;

/** Whether there is anything to draw. Zeros count: they were measured. */
export const hasNumbers = (points: Point[], series: Series[]) =>
  points.some((point) => series.some((one) => valueOf(point, one) !== null));

/** Null when no part of it was measured. */
export const sumOf = (point: Point, series: Series[]) => {
  const values = series.map((one) => valueOf(point, one)).filter((value) => value !== null);
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) : null;
};

export const largestOf = (points: Point[], measure: (point: Point) => number | null) =>
  Math.max(0, ...points.map((point) => measure(point) ?? 0));

/** Neighbors in the same state, so that a gap is one shape and not one for each day. */
export const runsOf = (points: Point[], state: PointState) =>
  points.reduce<{ start: number; length: number }[]>((runs, point, index) => {
    if (point.state !== state) return runs;
    const last = runs.at(-1);
    if (last && last.start + last.length === index) last.length += 1;
    else runs.push({ start: index, length: 1 });
    return runs;
  }, []);

/**
 * Drops the oldest steps from before counting started, down to `least` steps, so the first days of counting aren't a
 * sliver at the end of an empty chart. Whoever shows it says since when it was counted.
 */
export const trimBefore = (points: Point[], least: number) => {
  const first = points.findIndex(({ state }) => state !== "before");
  const start = first === -1 ? points.length : first;
  return points.slice(Math.max(0, Math.min(start, points.length - least)));
};
