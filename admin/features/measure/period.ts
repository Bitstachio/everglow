/** Days run from midnight to midnight here, because Everglow counts them that way. */
const TIME_ZONE = "America/Toronto";

const DAY_MS = 86_400_000;

export const PERIODS = [7, 30, 90] as const;

export type Period = { days: number; from: string; to: string };

const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Today isn't over, so the last day that can be counted is yesterday. */
export const lastDays = (days: number, now = Date.now()): Period => {
  // The Swedish format is the ISO one: 2026-12-21.
  const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: TIME_ZONE });
  const yesterday = Date.parse(today) - DAY_MS;
  return { days, from: isoDay(yesterday - (days - 1) * DAY_MS), to: isoDay(yesterday) };
};

/** The period in the address, such as ?days=90. Anything else means 30 days. */
export const periodFrom = (days: string | string[] | undefined, now?: number): Period =>
  lastDays(PERIODS.find((period) => String(period) === days) ?? 30, now);

const dayFormat = (options: Intl.DateTimeFormatOptions) =>
  // The day already is a Toronto day. Reading it as UTC keeps it from moving.
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });

const short = dayFormat({ month: "short", day: "numeric" });
const long = dayFormat({ weekday: "short", month: "short", day: "numeric" });

/** "Dec 20". */
export const shortDay = (day: string) => short.format(Date.parse(day));

/** "Sun, Dec 20". */
export const longDay = (day: string) => long.format(Date.parse(day));

export const isWeekend = (day: string) => [0, 6].includes(new Date(day).getUTCDay());
