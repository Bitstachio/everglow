import { clockFields, type ClockFields } from "./time-zone";

/**
 * The product date style: English, day before month, a short month name, and a
 * 24-hour clock. The year is printed only when it is not the current calendar
 * year, so a date reads "Fri, 20 Nov" this year and "Fri, 20 Nov 2024" otherwise.
 *
 * A moment is printed on the phone's clock, or on the clock of the time zone
 * given last. Anything about an event takes the event's (lib/event-clock.ts).
 */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type DateInput = Date | string | number;

/** Calendar day from the API (`YYYY-MM-DD`), with no time of day. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const toDate = (value: DateInput): Date => {
  if (value instanceof Date) return value;
  // `new Date("YYYY-MM-DD")` is UTC midnight and shifts the day west of UTC.
  if (typeof value === "string" && DATE_ONLY.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }
  return new Date(value);
};

const pad = (value: number): string => String(value).padStart(2, "0");

/** A calendar day has no clock, so it reads the same in every zone. */
const fieldsOf = (value: DateInput, timeZone?: string): ClockFields =>
  clockFields(toDate(value), typeof value === "string" && DATE_ONLY.test(value) ? undefined : timeZone);

const printDate = ({ weekday, day, month, year }: ClockFields, withYear: boolean): string =>
  `${WEEKDAYS[weekday]}, ${day} ${MONTHS[month]}${withYear ? ` ${year}` : ""}`;

/** "Fri, 20 Nov", or "Fri, 20 Nov 2024" when `date` is not in `now`'s year. */
export const formatDate = (value: DateInput, now: Date = new Date(), timeZone?: string): string => {
  const date = fieldsOf(value, timeZone);
  return printDate(date, date.year !== clockFields(now, timeZone).year);
};

/** "19:00". Midnight is "00:05", never "24:05". */
export const formatTime = (value: DateInput, timeZone?: string): string => {
  const { hour, minute } = fieldsOf(value, timeZone);
  return `${pad(hour)}:${pad(minute)}`;
};

/** "19:00" for a time of day counted in minutes after midnight. */
export const formatMinutes = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** "Fri, 20 Nov, 19:00", with the year when it is not the current one. */
export const formatDateTime = (value: DateInput, now: Date = new Date(), timeZone?: string): string =>
  `${formatDate(value, now, timeZone)}, ${formatTime(value, timeZone)}`;

/** When saved data was loaded: "21:40" today, "Wed, 18 Oct" on an earlier day. */
export const formatSavedAt = (value: DateInput, now: Date = new Date()): string => {
  const date = toDate(value);
  return date.toDateString() === now.toDateString() ? formatTime(date) : formatDate(date, now);
};

/**
 * "Sat, 12 Sep – Mon, 21 Sep". Both ends carry a year when they fall in
 * different years, or when neither is the current year.
 */
export const formatDateRange = (from: DateInput, to: DateInput, now: Date = new Date(), timeZone?: string): string => {
  const start = fieldsOf(from, timeZone);
  const end = fieldsOf(to, timeZone);
  const withYear = start.year !== end.year || end.year !== clockFields(now, timeZone).year;
  return `${printDate(start, withYear)} – ${printDate(end, withYear)}`;
};

/** "November 2026". A calendar heading always names its year. */
export const formatMonth = (value: DateInput): string => {
  const date = toDate(value);
  return `${MONTHS_LONG[date.getMonth()]} ${date.getFullYear()}`;
};

/** "Oct 2026". A "since" line always names its year. */
export const formatMonthYear = (value: DateInput): string => {
  const date = toDate(value);
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
};
