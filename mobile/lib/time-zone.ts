/**
 * What a clock on the wall shows in another time zone. Dates in JavaScript only
 * know the phone's own zone; an event has its own (docs/event-quotas.md).
 */

/** A moment as it reads on a calendar and a clock. `month` is 0 to 11 and `weekday` 0 (Sunday) to 6, as on Date. */
export type ClockFields = {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
};

// Making a formatter is slow, and lists format many dates in the same zone.
const formatters = new Map<string, Intl.DateTimeFormat | null>();

/** Null when the phone does not know the zone: its list can be older than the server's. */
const formatterFor = (timeZone: string): Intl.DateTimeFormat | null => {
  const known = formatters.get(timeZone);
  if (known !== undefined) return known;
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
  } catch {
    // Unknown zone: callers use the phone's clock.
  }
  formatters.set(timeZone, formatter);
  return formatter;
};

/** Whether the phone can tell the time there. */
export const isKnownTimeZone = (timeZone: string): boolean => formatterFor(timeZone) !== null;

const phoneFields = (date: Date): ClockFields => ({
  year: date.getFullYear(),
  month: date.getMonth(),
  day: date.getDate(),
  weekday: date.getDay(),
  hour: date.getHours(),
  minute: date.getMinutes(),
});

/** `date` as it reads in `timeZone`, or on the phone's own clock when the zone is missing or unknown. */
export const clockFields = (date: Date, timeZone?: string): ClockFields => {
  const formatter = timeZone ? formatterFor(timeZone) : null;
  if (!formatter) return phoneFields(date);

  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const { type, value } of formatter.formatToParts(date)) parts[type] = Number(value);
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0 } = parts;
  return {
    year,
    month: month - 1,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    hour,
    minute,
  };
};

/** Midnight on the phone, of the day it is in `timeZone` at `date`: for calendars, which count in the phone's days. */
export const calendarDayIn = (date: Date, timeZone?: string): Date => {
  const { year, month, day } = clockFields(date, timeZone);
  return new Date(year, month, day);
};

/** Whether a clock in `timeZone` shows something else than the phone's at `date`. Two zones can share a clock. */
export const clockDiffers = (date: Date, timeZone: string): boolean => {
  const there = clockFields(date, timeZone);
  const here = phoneFields(date);
  return there.day !== here.day || there.hour !== here.hour || there.minute !== here.minute;
};

/** Places whose name the zone's id can't spell. */
const PLACES: Record<string, string | undefined> = {
  "America/St_Johns": "St. John’s",
  "America/Sao_Paulo": "São Paulo",
  "America/Bogota": "Bogotá",
  "America/Cancun": "Cancún",
};

/** The place a zone is named after: "Vancouver" for `America/Vancouver`. */
export const timeZonePlace = (timeZone: string): string => {
  const place = PLACES[timeZone];
  if (place) return place;
  if (/^(Etc\/)?(UTC|UCT|GMT|Zulu|Universal|GMT[+-]?0)$/.test(timeZone)) return "UTC";
  // The sign in these names is the other way round: Etc/GMT+5 is five hours behind UTC.
  const offset = /^Etc\/GMT([+-])(\d{1,2})$/.exec(timeZone);
  if (offset) return `UTC${offset[1] === "+" ? "−" : "+"}${offset[2]}`;
  const name = timeZone.slice(timeZone.lastIndexOf("/") + 1);
  return name.replaceAll("_", " ");
};
