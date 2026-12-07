import { formatFilterDay, parseFilterDay } from "../utils";
import type { PhotoDayResponseDto } from "../types";
import { deviceTimeZone } from "./new-event";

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

/**
 * The zone the day bounds above are built in: the JS engine's own, which is
 * the device's. The days list is asked for in this zone, so each day it
 * returns covers exactly the range the gallery then asks for.
 */
export const galleryTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || deviceTimeZone();

/** The one upload day the filter is set to, or null for any time. */
export const galleryUploadedDay = (filters: GalleryFilters): string | null =>
  filters.uploadedFrom !== null && filters.uploadedFrom === filters.uploadedTo ? filters.uploadedFrom : null;

/** Narrow the filter to one upload day, or clear it with null. */
export const withGalleryUploadedDay = (filters: GalleryFilters, day: string | null): GalleryFilters => ({
  ...filters,
  uploadedFrom: day,
  uploadedTo: day,
});

/**
 * The days the Upload date step offers, newest first. A chosen day that has
 * no photos with the other filters stays in the list with a count of 0, so
 * the choice is still there to see and change.
 */
export const galleryDayOptions = (days: PhotoDayResponseDto[], chosen: string | null): PhotoDayResponseDto[] => {
  if (chosen === null || days.some((day) => day.date === chosen)) return days;
  return [...days, { date: chosen, count: 0 }].sort((a, b) => b.date.localeCompare(a.date));
};

/** "today" or "yesterday" when a YYYY-MM-DD day is one of those, else null. */
export const galleryRelativeDay = (day: string, now: Date = new Date()): "today" | "yesterday" | null => {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === formatFilterDay(now)) return "today";
  if (day === formatFilterDay(yesterday)) return "yesterday";
  return null;
};
