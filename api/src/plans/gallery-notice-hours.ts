import { DateTime } from "luxon";
import { Prisma } from "generated/prisma/client";

/**
 * When the pushes about a gallery's schedule (GALLERY_OPENED, GALLERY_CLOSING)
 * may go out, as hours on the clock of the person who gets them: from 09:00
 * until 21:00. Which day they are about is the event's calendar
 * (docs/notifications.md §3, "When the gallery pushes go out"). Report pushes
 * keep to the same hours, unless a report is severe.
 */
export const GALLERY_NOTICE_FROM_HOUR = 9;
export const GALLERY_NOTICE_UNTIL_HOUR = 21;

const morningOf = (time: DateTime): DateTime => time.startOf("day").set({ hour: GALLERY_NOTICE_FROM_HOUR });

/** The next 09:00 in `timezone` when `now` is outside the notice hours there, or null when it is within them. */
export const nextNoticeMorning = (timezone: string, now: Date): Date | null => {
  const local = DateTime.fromJSDate(now, { zone: timezone });
  if (local.hour < GALLERY_NOTICE_FROM_HOUR) return morningOf(local).toJSDate();
  return local.hour < GALLERY_NOTICE_UNTIL_HOUR ? null : morningOf(local.plus({ days: 1 })).toJSDate();
};

/**
 * Until when a push about a gallery has to wait for someone in `timezone`, or
 * null when it may go out at `now`. Outside the notice hours it waits for
 * their next morning, unless the gallery will have closed by then: late in the
 * evening is better than never, but never between midnight and 09:00.
 */
export const galleryNoticeWaitsUntil = (
  { timezone, galleryClosesAt }: { timezone: string; galleryClosesAt: Date | null },
  now: Date,
): Date | null => {
  const morning = nextNoticeMorning(timezone, now);
  if (!morning || !galleryClosesAt || galleryClosesAt > morning) return morning;
  const isEvening = DateTime.fromJSDate(now, { zone: timezone }).hour >= GALLERY_NOTICE_UNTIL_HOUR;
  return isEvening ? null : morning;
};

/** The first 09:00 in `timezone` of an event day that began at `dayStart`, which can be a day later further east. */
const firstMorningOf = (dayStart: Date, timezone: string): DateTime => {
  const start = DateTime.fromJSDate(dayStart, { zone: timezone });
  return start <= morningOf(start) ? morningOf(start) : morningOf(start.plus({ days: 1 }));
};

/**
 * Whether a push about the event day that began at `dayStart` may go out at
 * `now` to someone in `timezone`: from their first 09:00 in that day on. An
 * evening in which the event's day has only just begun further east is too
 * early. Outside the notice hours it waits (galleryNoticeWaitsUntil).
 */
export const isGalleryNoticeTime = (
  { timezone, dayStart, galleryClosesAt }: { timezone: string; dayStart: Date; galleryClosesAt: Date | null },
  now: Date,
): boolean =>
  now >= firstMorningOf(dayStart, timezone).toJSDate() &&
  galleryNoticeWaitsUntil({ timezone, galleryClosesAt }, now) === null;

/** When people hear once more, on a gallery's last day, that it closes: at this hour, or so long before it closes. */
const LAST_DAY_REMINDER_HOUR = 18;
const LAST_DAY_REMINDER_MS_BEFORE = 6 * 60 * 60 * 1000;

/**
 * Whether `now`, on the gallery's last day, is a time to remind someone in
 * `timezone` who already knew: from 18:00 there, or from six hours before it
 * closes when that is earlier, and never outside the notice hours.
 */
export const isLastDayReminderTime = (
  event: { timezone: string; galleryClosesAt: Date },
  timezone: string,
  now: Date,
): boolean => {
  if (nextNoticeMorning(timezone, now)) return false;
  const dayStart = DateTime.fromJSDate(now, { zone: event.timezone }).startOf("day").toJSDate();
  const evening = firstMorningOf(dayStart, timezone).set({ hour: LAST_DAY_REMINDER_HOUR });
  return now.getTime() >= Math.min(evening.toMillis(), event.galleryClosesAt.getTime() - LAST_DAY_REMINDER_MS_BEFORE);
};

/** What `membersToNotify` reads: each member, with the time zone of the phone they last used. */
export const noticeMemberSelect = {
  userId: true,
  user: {
    select: {
      devices: {
        where: { timezone: { not: null } },
        orderBy: { lastSeenAt: "desc" },
        take: 1,
        select: { timezone: true },
      },
    },
  },
} satisfies Prisma.EventAccessSelect;

type NoticeMember = Prisma.EventAccessGetPayload<{ select: typeof noticeMemberSelect }>;

/**
 * The members for whom `now` is a time to hear about the event day that `day`
 * falls on. Someone whose phone never told its time zone (an older app, no
 * notifications) is taken to be where the event is.
 */
export const membersToNotify = (
  members: NoticeMember[],
  { timezone, galleryClosesAt }: { timezone: string; galleryClosesAt: Date | null },
  day: Date,
  now: Date,
): string[] => {
  const dayStart = DateTime.fromJSDate(day, { zone: timezone }).startOf("day").toJSDate();
  return members
    .filter(({ user }) =>
      isGalleryNoticeTime({ timezone: user.devices[0]?.timezone ?? timezone, dayStart, galleryClosesAt }, now),
    )
    .map(({ userId }) => userId);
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

/**
 * How far back the opening job looks for galleries that opened. One that
 * opened at midnight waits 9 hours for its push where the event is, and up to
 * a day for a member far away. This reaches past the morning after that too,
 * so jobs that missed a whole day still send it.
 */
const OPENING_LOOKBACK_MS = 48 * 60 * 60 * 1000;

/** People are only told that a gallery opened when it did so after this moment. */
export const openedSince = (now: Date): Date => new Date(now.getTime() - OPENING_LOOKBACK_MS);

/** Galleries shorter than this get no 7-day reminder. */
const MIN_WINDOW_DAYS_FOR_7D = 14;

/** Whether today, on the event's calendar, people hear that it closes in 7 days. */
export const isSevenDayReminderDay = (
  event: { timezone: string; galleryClosesAt: Date; galleryWindowDays: number | null },
  now: Date,
): boolean =>
  event.galleryWindowDays !== null &&
  event.galleryWindowDays >= MIN_WINDOW_DAYS_FOR_7D &&
  daysUntilLastGalleryDay(event, now) === 7;

/**
 * Whether today, on the event's calendar, is a day to tell people about new
 * photos: from its second day on, but not on a day a closing reminder goes
 * out, the last day or the day before it.
 */
export const isNewPhotosDay = (
  event: { timezone: string; galleryOpensAt: Date; galleryClosesAt: Date | null; galleryWindowDays: number | null },
  now: Date,
): boolean => {
  const { timezone, galleryOpensAt, galleryClosesAt } = event;
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf("day");
  if (DateTime.fromJSDate(galleryOpensAt, { zone: timezone }).startOf("day") >= today) return false;
  if (!galleryClosesAt) return true;
  const closing = { ...event, galleryClosesAt };
  return daysUntilLastGalleryDay(closing, now) > 1 && !isSevenDayReminderDay(closing, now);
};

/** The end of the day `now` falls on in `timezone`: until then "today" and "tomorrow" mean what they meant at `now`. */
export const endOfLocalDay = (timezone: string, now: Date): Date =>
  DateTime.fromJSDate(now, { zone: timezone }).endOf("day").toJSDate();
