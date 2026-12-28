import { Event } from "generated/prisma/client";
import { DateTime } from "luxon";

/** When an event's gallery opens and closes. */
export interface GallerySchedule {
  galleryOpensAt: Date;
  /** Null when the plan never closes a gallery. */
  galleryClosesAt: Date | null;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

// Intl also accepts fixed offsets such as "+05:00". Those have no daylight-saving
// rules, so galleries would sit an hour off for half the year in real places.
const UTC_OFFSET = /^[+-]\d{2}(?::\d{2})?$/;

/**
 * The canonical IANA id for `timeZone`, or null when it is missing, unknown, or
 * a fixed UTC offset. Wrong case and zone aliases resolve to the spelling
 * Intl stores (europe/berlin → Europe/Berlin).
 */
export const canonicalizeIanaTimeZone = (timeZone: string): string | null => {
  if (!timeZone || UTC_OFFSET.test(timeZone)) return null;
  try {
    const resolved = new Intl.DateTimeFormat(undefined, { timeZone }).resolvedOptions().timeZone;
    if (UTC_OFFSET.test(resolved)) return null;
    return resolved;
  } catch {
    return null;
  }
};

/** True when `timeZone` is a real IANA id (not a UTC offset). */
export const isIanaTimeZone = (timeZone: string): boolean => canonicalizeIanaTimeZone(timeZone) !== null;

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

/**
 * When the gallery closes if an organizer ends its event at `now`: at the end
 * of the next day on the event's calendar, so everyone has time to save the
 * photos, or on its own date if that comes first (docs/event-quotas.md).
 */
export const galleryClosesAtOnceEnded = (
  { galleryClosesAt, timezone }: Pick<Event, "galleryClosesAt" | "timezone">,
  now: Date = new Date(),
): Date => {
  const endOfTomorrow = DateTime.fromJSDate(now, { zone: timezone }).plus({ days: 1 }).endOf("day").toJSDate();
  return galleryClosesAt && galleryClosesAt < endOfTomorrow ? galleryClosesAt : endOfTomorrow;
};

/**
 * When the gallery closes if the platform restores its event at `now`. A
 * suspension stops the clock: the days the gallery should have been open but
 * nobody could use it are added, rounded up to whole days on the event's
 * calendar, so it still closes at the end of a day and nobody gets back less
 * than they lost. The time since a closing date that passed meanwhile counts
 * too, or the new one could be over already (docs/event-quotas.md).
 *
 * The date stays as it is for a gallery that lost nothing: one that hasn't
 * opened yet, one that had closed before the suspension, and one an organizer
 * closed on purpose, before it or during it.
 */
export const galleryClosesAtOnceRestored = (
  event: Pick<Event, "suspendedAt" | "galleryOpensAt" | "galleryClosesAt" | "deactivatedAt" | "timezone">,
  now: Date = new Date(),
): Date | null => {
  const { suspendedAt, galleryOpensAt, galleryClosesAt, deactivatedAt, timezone: zone } = event;
  if (!galleryClosesAt || !suspendedAt || deactivatedAt || galleryClosesAt <= suspendedAt) return galleryClosesAt;

  const stoppedAt = suspendedAt > galleryOpensAt ? suspendedAt : galleryOpensAt;
  if (stoppedAt >= now) return galleryClosesAt;

  const lost = DateTime.fromJSDate(now, { zone }).diff(DateTime.fromJSDate(stoppedAt, { zone }), "days").days;
  return DateTime.fromJSDate(galleryClosesAt, { zone })
    .plus({ days: Math.ceil(lost) })
    .toJSDate();
};
