import { DateTime } from "luxon";

/**
 * When the pushes about a gallery's schedule (GALLERY_OPENED, GALLERY_CLOSING)
 * may go out, as hours on the clock of the event's own time zone: from 09:00
 * until 21:00. Galleries open and close at midnight, when nobody wants a push.
 */
export const GALLERY_NOTICE_FROM_HOUR = 9;
export const GALLERY_NOTICE_UNTIL_HOUR = 21;

/**
 * Whether a push about this gallery may go out at `now`. Outside the notice
 * hours it waits for the next morning, unless the gallery will have closed by
 * then: late in the evening is better than never.
 */
export const isGalleryNoticeTime = (
  { timezone, galleryClosesAt }: { timezone: string; galleryClosesAt: Date | null },
  now: Date,
): boolean => {
  const local = DateTime.fromJSDate(now, { zone: timezone });
  if (local.hour >= GALLERY_NOTICE_FROM_HOUR && local.hour < GALLERY_NOTICE_UNTIL_HOUR) return true;
  if (galleryClosesAt === null) return false;

  const thisMorning = local.startOf("day").set({ hour: GALLERY_NOTICE_FROM_HOUR });
  const nextMorning = local < thisMorning ? thisMorning : thisMorning.plus({ days: 1 });
  return galleryClosesAt.getTime() <= nextMorning.toMillis();
};

/**
 * Calendar days in the event's time zone from `now` to the gallery's last open
 * day: 0 on the last day itself, 1 the day before. A gallery closes at the end
 * of its last day, so one that "closes tomorrow" has more than 24 hours left
 * until late on the day before.
 */
export const daysUntilLastGalleryDay = (
  { timezone, galleryClosesAt }: { timezone: string; galleryClosesAt: Date },
  now: Date,
): number => {
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf("day");
  // A millisecond back: a gallery that closes at exactly midnight is last open the day before.
  const lastDay = DateTime.fromMillis(galleryClosesAt.getTime() - 1, { zone: timezone }).startOf("day");
  return Math.round(lastDay.diff(today, "days").days);
};

/** The end of the day `now` falls on in `timezone`: until then "today" and "tomorrow" mean what they meant at `now`. */
export const endOfLocalDay = (timezone: string, now: Date): Date =>
  DateTime.fromJSDate(now, { zone: timezone }).endOf("day").toJSDate();
