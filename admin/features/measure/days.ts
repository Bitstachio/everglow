import { type Point, type PointState, trimBefore } from "@/components/charts/points";
import type { DayStatus } from "@/features/measure/api";
import { longDay, shortDay } from "@/features/measure/period";

/** The first days of counting fill at least a week of the chart, so one day isn't a sliver at its edge. */
const LEAST_DAYS = 7;
const LEAST_WEEKS = 4;

/** The charts by week always show these, whatever the period of the page: 30 days are too few to see a direction. */
export const WEEKS = 12;
export const WEEK_DAYS = 7;

type Day = { day: string; status?: DayStatus };

const states: Record<DayStatus, PointState | undefined> = {
  COUNTED: undefined,
  COUNTED_LATE: "late",
  PARTIAL: "partial",
  MISSING: "missing",
  BEFORE_COLLECTION: "before",
  // Whatever it means, it isn't a plain "counted", so don't let it pass for one.
  UNKNOWN: "partial",
};

/** The state of a day, for a column of a CSV. */
export const statusNames: Record<DayStatus, string> = {
  COUNTED: "Counted",
  COUNTED_LATE: "Counted later",
  PARTIAL: "Not complete",
  MISSING: "Not counted",
  BEFORE_COLLECTION: "Before counting started",
  UNKNOWN: "Unknown",
};

/** One step of the chart for each day. Days without a status are read from the rows themselves and have no gaps. */
export const dayPoints = <T extends Day>(days: T[], valuesOf: (day: T) => Point["values"]): Point[] =>
  trimBefore(
    days.map((one) => ({
      label: shortDay(one.day),
      name: longDay(one.day),
      values: valuesOf(one),
      state: one.status && states[one.status],
    })),
    LEAST_DAYS,
  );

/**
 * For how things stood at the end of a day, which can't be counted later. Its gaps come from the numbers themselves:
 * a day without one is a gap, and everything before the first one is from before counting started.
 */
export const measuredPoints = <T extends Day>(days: T[], key: string, valueOf: (day: T) => number | null): Point[] => {
  const first = days.findIndex((one) => valueOf(one) !== null);
  return dayPoints(
    days.map((one, index) => ({
      day: one.day,
      value: valueOf(one),
      status:
        valueOf(one) !== null ? "COUNTED" : first === -1 || index < first ? "BEFORE_COLLECTION" : ("MISSING" as const),
    })),
    ({ value }) => ({ [key]: value }),
  );
};

/** What a week says about itself when its days don't all say the same. */
const weekState = (week: Day[]): PointState | undefined => {
  const statuses = new Set(week.map(({ status = "COUNTED" }) => status));
  if (statuses.size === 1) return states[[...statuses][0]!];
  // Late days are only a little low. A week with a day missing is short of that whole day.
  return [...statuses].every((status) => status === "COUNTED" || status === "COUNTED_LATE") ? "late" : "partial";
};

const sum = (values: (number | null)[]) => {
  const known = values.filter((value) => value !== null);
  return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
};

/** Seven days at a time from the first day, so ask for whole weeks. */
export const weeksOf = <T>(days: T[]): T[][] =>
  Array.from({ length: Math.ceil(days.length / WEEK_DAYS) }, (_, week) =>
    days.slice(week * WEEK_DAYS, (week + 1) * WEEK_DAYS),
  );

/** One step of the chart for each week, with the days added up. */
export const weekPoints = <T extends Day>(days: T[], valuesOf: (day: T) => Point["values"]): Point[] =>
  trimBefore(
    weeksOf(days).map((week) => {
      const values = week.map(valuesOf);
      return {
        label: shortDay(week[0]!.day),
        name: `${shortDay(week[0]!.day)} to ${shortDay(week.at(-1)!.day)}`,
        values: Object.fromEntries(
          Object.keys(values[0]!).map((key) => [key, sum(values.map((value) => value[key] ?? null))]),
        ),
        state: weekState(week),
      };
    }),
    LEAST_WEEKS,
  );
