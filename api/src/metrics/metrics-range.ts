import { BadRequestException } from "@nestjs/common";
import { DateTime } from "luxon";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { REPORTING_TIME_ZONE, reportingDay } from "src/common/utils/reporting-day";
import { parseCalendarDate } from "src/plans/gallery-schedule";

/** The longest range a request may ask for. Twelve weeks, the longest chart, fits in it. */
export const METRICS_MAX_DAYS = 90;

/** The range when none is asked for. */
export const METRICS_DEFAULT_DAYS = 30;

/** The days a request is about, both ends included, and as many right before them to compare with. */
export interface MetricsRange {
  from: string;
  to: string;
  /** Every day of the range, oldest first, as `YYYY-MM-DD`. */
  days: string[];
  previousFrom: string;
  previousTo: string;
  /** Every day from `previousFrom` to `previousTo`, oldest first. */
  previousDays: string[];
}

/** `day` moved by `days` on the calendar. */
export const addDays = (day: string, days: number): string =>
  DateTime.fromISO(day, { zone: "utc" }).plus({ days }).toFormat("yyyy-MM-dd");

/** The moment a reporting day begins. The end of a day is the start of the next one, also when the clocks change. */
export const startOfReportingDay = (day: string): Date =>
  DateTime.fromISO(day, { zone: REPORTING_TIME_ZONE }).startOf("day").toJSDate();

/** A day as Prisma reads and writes a `@db.Date` column. */
export const dateColumn = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** Every day from `from` to `to`, both included. */
const daysBetween = (from: string, to: string): string[] => {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
};

const parseDay = (name: string, value: string): string => {
  const day = parseCalendarDate(value);
  if (!day) throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_FORMAT(name, value));
  return day;
};

/**
 * The range a request asked for. It ends yesterday at the latest: today isn't
 * over, and a number that is still growing next to whole days reads as a drop.
 */
export const resolveMetricsRange = (query: { from?: string; to?: string }, now: Date = new Date()): MetricsRange => {
  const yesterday = addDays(reportingDay(now), -1);
  const to = query.to === undefined ? yesterday : parseDay("to", query.to);
  const from = query.from === undefined ? addDays(to, 1 - METRICS_DEFAULT_DAYS) : parseDay("from", query.from);

  if (to > yesterday) {
    throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("to", to, "a day that is over in Toronto"));
  }
  if (from > to) throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("from", from, `no later than ${to}`));
  if (from < addDays(to, 1 - METRICS_MAX_DAYS)) {
    throw new BadRequestException(
      RESPONSE_TEMPLATES.INVALID_VALUE("from", from, `at most ${METRICS_MAX_DAYS} days with ${to} included`),
    );
  }

  const days = daysBetween(from, to);
  const previousFrom = addDays(from, -days.length);
  const previousTo = addDays(from, -1);
  return { from, to, days, previousFrom, previousTo, previousDays: daysBetween(previousFrom, previousTo) };
};
