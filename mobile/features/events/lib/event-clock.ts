import { formatDate, formatDateRange, formatDateTime, type DateInput } from "@/lib/format-date";
import { clockDiffers, timeZonePlace } from "@/lib/time-zone";
import type { TFunction } from "i18next";
import type { EventResponseDto } from "../types";

/**
 * Dates on an event read on the event's own clock, for everyone: a roll in
 * Vancouver that is open until 7 July says 7 July in Halifax too, where its last
 * minute is already 8 July. How long something still takes needs no clock and
 * is the same everywhere (docs/event-quotas.md).
 */
type OnAClock = Pick<EventResponseDto, "timezone">;

/** "Tue, 7 Jul": the day a moment falls on at the event. */
export const formatEventDay = ({ timezone }: OnAClock, value: DateInput, now?: Date): string =>
  formatDate(value, now, timezone);

/** "Wed, 1 Jul – Tue, 7 Jul", both days at the event. */
export const formatEventRange = ({ timezone }: OnAClock, from: DateInput, to: DateInput, now?: Date): string =>
  formatDateRange(from, to, now, timezone);

/**
 * "Tue, 7 Jul, 23:59" at the event. Where the phone's clock shows another time
 * the event's place is named, so nobody reads it as their own:
 * "Tue, 7 Jul, 23:59 Vancouver time". That name never breaks over two lines.
 */
export const formatEventMoment = (
  t: TFunction<"event">,
  { timezone }: OnAClock,
  value: string | Date,
  now?: Date,
): string => {
  const when = formatDateTime(value, now, timezone);
  if (!clockDiffers(new Date(value), timezone)) return when;
  return t("time.elsewhere", { when, place: timeZonePlace(timezone).replaceAll(" ", "\u00a0") });
};
