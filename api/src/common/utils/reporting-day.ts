import { DateTime } from "luxon";

/**
 * The time zone whose calendar days the admin numbers are counted in. One zone
 * for all of them, whatever zone an event is in, so that a day means the same
 * 24 hours in every table and tables can be read side by side. Photos arrive
 * mostly in the evening, and a UTC day would cut a Canadian or American evening
 * in two. Days already stored keep the zone they were counted in, so changing it
 * would mix two kinds of days.
 */
export const REPORTING_TIME_ZONE = "America/Toronto";

/** The reporting day `at` falls on, as `YYYY-MM-DD`. */
export const reportingDay = (at: Date = new Date()): string =>
  DateTime.fromJSDate(at, { zone: REPORTING_TIME_ZONE }).toFormat("yyyy-MM-dd");
