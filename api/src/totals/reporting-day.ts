import { DateTime } from "luxon";

/**
 * The time zone whose calendar days the admin dashboard counts in
 * (docs/usage-numbers.md). Photos arrive mostly in the evening, and a UTC day
 * would cut a Canadian or American evening in two. Days already stored keep
 * the zone they were counted in, so changing it would mix two kinds of days.
 */
export const REPORTING_TIME_ZONE = "America/Toronto";

/** The `count` latest days that are over at `now`, newest first, as `YYYY-MM-DD`. Counted on the calendar, so a 23- or 25-hour day is one day. */
export const lastFullDays = (now: Date, count: number): string[] => {
  const today = DateTime.fromJSDate(now, { zone: REPORTING_TIME_ZONE });
  return Array.from({ length: count }, (_, index) => today.minus({ days: index + 1 }).toFormat("yyyy-MM-dd"));
};
