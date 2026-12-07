import { formatFilterDay, parseFilterDay } from "../utils";
import { startOfDay } from "./new-event";

/** Draft / applied filters for the event gallery Filter sheet. */
export type GalleryFilters = {
  /** Uploaders to include. Empty means everyone (no people filter). */
  addedByIds: string[];
  /** Inclusive upload-day bounds as YYYY-MM-DD in the device calendar. Null = open. */
  uploadedFrom: string | null;
  uploadedTo: string | null;
};

export const DEFAULT_GALLERY_FILTERS: GalleryFilters = {
  addedByIds: [],
  uploadedFrom: null,
  uploadedTo: null,
};

/** Active means any narrowing filter. */
export const hasActiveGalleryFilters = (filters: GalleryFilters) =>
  filters.addedByIds.length > 0 || filters.uploadedFrom !== null || filters.uploadedTo !== null;

/** Stable key segment for gallery query caches. */
export const galleryFilterKey = (filters: GalleryFilters) => {
  if (!hasActiveGalleryFilters(filters)) return null;
  return [[...filters.addedByIds].sort().join(","), filters.uploadedFrom ?? "", filters.uploadedTo ?? ""].join("|");
};

/** Empty draft = no people filter (Everyone). Checkboxes follow the list literally. */
export const isEveryoneAddedBySelected = (draftIds: string[]) => draftIds.length === 0;

/** Clears the people filter so it stays inactive. */
export const selectEveryoneAddedBy = (): string[] => [];

/** Toggle one person in the Added by checklist. Empty stays empty (no auto-select-all). */
export const toggleAddedByPerson = (draftIds: string[], userId: string): string[] =>
  draftIds.includes(userId) ? draftIds.filter((id) => id !== userId) : [...draftIds, userId];

/** Start of `YYYY-MM-DD` in the device timezone, as an ISO instant for createdAfter. */
export const galleryUploadedAfterIso = (day: string | null): string | undefined => {
  if (!day) return undefined;
  const date = parseFilterDay(day);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
};

/** End of `YYYY-MM-DD` in the device timezone, as an ISO instant for createdBefore. */
export const galleryUploadedBeforeIso = (day: string | null): string | undefined => {
  if (!day) return undefined;
  const date = parseFilterDay(day);
  date.setHours(23, 59, 59, 999);
  return date.toISOString();
};

/** The days photos can have been added on, as local midnights. */
export type GalleryUploadDays = { first: Date; last: Date };

/**
 * From the gallery's opening day through today, or through its closing day
 * once it has closed. Null before it opens.
 */
export const galleryUploadDays = (
  opensAt: string,
  closesAt: string | null,
  now: Date = new Date(),
): GalleryUploadDays | null => {
  const closed = closesAt !== null && new Date(closesAt) < now;
  const first = startOfDay(new Date(opensAt));
  const last = startOfDay(closed ? new Date(closesAt) : now);
  return last < first ? null : { first, last };
};

export const isGalleryUploadDay = (day: Date, days: GalleryUploadDays | null) => {
  if (!days) return false;
  const time = startOfDay(day).getTime();
  return time >= days.first.getTime() && time <= days.last.getTime();
};

/** The one upload day the filter is set to, or null for any time. */
export const galleryUploadedDay = (filters: GalleryFilters): string | null =>
  filters.uploadedFrom !== null && filters.uploadedFrom === filters.uploadedTo ? filters.uploadedFrom : null;

/** Narrow the filter to one upload day, or clear it with null. */
export const withGalleryUploadedDay = (filters: GalleryFilters, day: string | null): GalleryFilters => ({
  ...filters,
  uploadedFrom: day,
  uploadedTo: day,
});

export type GalleryDayChoice = "any" | "today" | "yesterday" | "day";

/** Which chip a draft lights up: a preset when the day is today or yesterday. */
export const galleryDayChoice = (filters: GalleryFilters, now: Date = new Date()): GalleryDayChoice => {
  if (filters.uploadedFrom === null && filters.uploadedTo === null) return "any";
  const day = galleryUploadedDay(filters);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === formatFilterDay(now)) return "today";
  if (day === formatFilterDay(yesterday)) return "yesterday";
  return "day";
};

/** Every upload day as YYYY-MM-DD, the most recent first. */
export const galleryUploadDayList = (days: GalleryUploadDays): string[] => {
  const list: string[] = [];
  for (const day = new Date(days.last); day >= days.first; day.setDate(day.getDate() - 1)) {
    list.push(formatFilterDay(day));
  }
  return list;
};

/** "today" or "yesterday" when a YYYY-MM-DD day is one of those, else null. */
export const galleryRelativeDay = (day: string, now: Date = new Date()): "today" | "yesterday" | null => {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === formatFilterDay(now)) return "today";
  if (day === formatFilterDay(yesterday)) return "yesterday";
  return null;
};
