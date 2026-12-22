import { DateTime } from "luxon";
import { REPORTING_TIME_ZONE } from "src/common/utils/reporting-day";

/** The `count` latest days that are over at `now`, newest first, as `YYYY-MM-DD`. Counted on the calendar, so a 23- or 25-hour day is one day. */
export const lastFullDays = (now: Date, count: number): string[] => {
  const today = DateTime.fromJSDate(now, { zone: REPORTING_TIME_ZONE });
  return Array.from({ length: count }, (_, index) => today.minus({ days: index + 1 }).toFormat("yyyy-MM-dd"));
};
