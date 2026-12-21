/**
 * Dates on a new roll: its default day, the days its gallery is open, and the
 * calendar in the "When it happens" slip. Plain functions so the screen hook
 * stays small and these stay testable. Event dates are calendar days only;
 * the device timezone is sent with create so the API can bound the gallery in
 * that zone. Moving the event keeps the zone.
 */

import { getCalendars } from "expo-localization";

/** IANA zone from the device calendar; UTC if the OS does not report one. */
export const deviceTimeZone = (): string => getCalendars()[0]?.timeZone ?? "UTC";

/** `YYYY-MM-DD` for a local Date (the create/update body). */
export const calendarDateString = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/** Local midnight for an API calendar day (`YYYY-MM-DD`) or an ISO instant. */
export const parseEventDate = (value: string): Date => {
  const ymd = value.slice(0, 10);
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day);
};

/** A new roll starts on today's calendar day. */
export const defaultEventDate = (now: Date = new Date()): Date => startOfDay(now);

export const startOfDay = (date: Date): Date => {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
};

export const endOfDay = (date: Date): Date => {
  const day = new Date(date);
  day.setHours(23, 59, 59, 999);
  return day;
};

export const startOfMonth = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), 1);

export const addMonths = (month: Date, count: number): Date =>
  new Date(month.getFullYear(), month.getMonth() + count, 1);

/** Whole months from one month to another: 0 for the same month, 1 for the next. */
export const monthsBetween = (from: Date, to: Date): number =>
  (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();

export const isSameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Move the selection onto another calendar day (local midnight). */
export const onDay = (_date: Date, day: Date): Date => startOfDay(day);

/**
 * When the gallery opens and closes, matching the API (`docs/event-quotas.md`):
 * start of the roll's local day (or now if that day has started), then end of
 * local day open+(N−1). Null `days` never closes.
 */
export const galleryWindow = (date: Date, days: number | null, now: Date = new Date()) => {
  const openStart = startOfDay(date);
  const opensAt = openStart > now ? openStart : now;
  if (days === null) return { opensAt, closesAt: null };
  const openDay = startOfDay(opensAt);
  const lastDay = new Date(openDay);
  lastDay.setDate(lastDay.getDate() + days - 1);
  return { opensAt, closesAt: endOfDay(lastDay) };
};

/** How the label names the day: "Today", "Tomorrow", or the date. */
export type EventDay = "today" | "tomorrow" | "date";

export const eventDay = (date: Date, now: Date = new Date()): EventDay => {
  if (isSameDay(date, now)) return "today";
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  return isSameDay(date, tomorrow) ? "tomorrow" : "date";
};

export type CalendarDayState = "open" | "selected" | "window" | "unavailable";

export type CalendarDay = { key: string; date: Date | null; state: CalendarDayState };

type CalendarOptions = {
  selected: Date;
  /** The days after the opening day through the closing day are marked as the window. */
  window: { opensAt: Date; closesAt: Date | null };
  /** Days before today can't be picked. */
  today: Date;
  /** The API's `newEvent.latestDate`; days after it can't be picked. */
  latest: Date;
};

/** A month in weeks from Sunday, blank cells before the 1st. */
export const calendarMonth = (month: Date, { selected, window, today, latest }: CalendarOptions): CalendarDay[] => {
  const first = startOfMonth(month);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const blanks = Array.from(
    { length: first.getDay() },
    (_, i): CalendarDay => ({
      key: `blank-${i}`,
      date: null,
      state: "unavailable",
    }),
  );
  const opensOn = startOfDay(window.opensAt).getTime();
  const closesOn = window.closesAt ? startOfDay(window.closesAt).getTime() : -Infinity;
  const firstDay = startOfDay(today).getTime();
  const lastDay = startOfDay(latest).getTime();

  const days = Array.from({ length }, (_, i): CalendarDay => {
    const date = new Date(first.getFullYear(), first.getMonth(), i + 1);
    const time = date.getTime();
    const state: CalendarDayState = isSameDay(date, selected)
      ? "selected"
      : time < firstDay || time > lastDay
        ? "unavailable"
        : time > opensOn && time <= closesOn
          ? "window"
          : "open";
    return { key: `day-${i + 1}`, date, state };
  });
  return [...blanks, ...days];
};

/** "S M T W T F S", from Sunday. */
export const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"] as const;
