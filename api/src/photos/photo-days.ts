/** One calendar day with photos, and how many. */
export interface PhotoDay {
  /** `YYYY-MM-DD` in the zone the days were counted in. */
  date: string;
  count: number;
}

/**
 * Counts upload times by calendar day in `timeZone`, newest day first. Days
 * without photos are left out. One formatter for every photo: the zone's
 * offset, daylight saving included, comes from the time zone database for
 * each instant.
 */
export const countByCalendarDay = (photos: { createdAt: Date }[], timeZone: string): PhotoDay[] => {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dayOf = (instant: Date): string => {
    const parts = Object.fromEntries(format.formatToParts(instant).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };

  const counts = new Map<string, number>();
  for (const { createdAt } of photos) {
    const date = dayOf(createdAt);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return [...counts]
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
};
