import { DateTime } from "luxon";

/** When an event's gallery opens and closes. */
export interface GallerySchedule {
  galleryOpensAt: Date;
  /** Null when the plan never closes a gallery. */
  galleryClosesAt: Date | null;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True when `timeZone` is a real IANA id. */
export const isIanaTimeZone = (timeZone: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
};

/** `YYYY-MM-DD`, or null when the string is not a calendar date. */
export const parseCalendarDate = (value: string): string | null => {
  if (!DATE_ONLY.test(value)) return null;
  const day = DateTime.fromISO(value, { zone: "utc" });
  return day.isValid && day.toISODate() === value ? value : null;
};

/** Prisma `@db.Date` / JSON date field as `YYYY-MM-DD`. */
export const calendarDateOf = (value: Date): string => {
  const day = DateTime.fromJSDate(value, { zone: "utc" });
  const ymd = day.toISODate();
  if (!ymd) throw new Error(`Invalid calendar date: ${value.toISOString()}`);
  return ymd;
};

/**
 * The schedule of a gallery for calendar day `eventDate` (`YYYY-MM-DD`) in
 * `timeZone`, open for `windowDays`. Day 1 is the open day. It opens at the
 * start of that local day, or at `now` if that day has already started, and
 * closes at the end of local day open+(N−1). A past event date never shortens
 * the window: the N days start on the local day it opens (docs/event-quotas.md).
 */
export const gallerySchedule = (
  eventDate: string,
  timeZone: string,
  windowDays: number | null,
  now: Date = new Date(),
): GallerySchedule => {
  const start = DateTime.fromISO(eventDate, { zone: timeZone }).startOf("day");
  if (!start.isValid) {
    throw new Error(`Invalid event date or timezone: ${eventDate} / ${timeZone}`);
  }

  const nowZoned = DateTime.fromJSDate(now, { zone: timeZone });
  const galleryOpensAt = start > nowZoned ? start.toJSDate() : now;

  if (windowDays === null) return { galleryOpensAt, galleryClosesAt: null };

  const openDay = DateTime.fromJSDate(galleryOpensAt, { zone: timeZone }).startOf("day");
  const galleryClosesAt = openDay
    .plus({ days: windowDays - 1 })
    .endOf("day")
    .toJSDate();
  return { galleryOpensAt, galleryClosesAt };
};
