import { formatDate, formatDateRange, type DateInput } from "@/lib/format-date";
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
