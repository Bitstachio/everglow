import { startOfDayIn } from "@/lib/time-zone";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { parseFilterDay } from "../utils";
import { eventPhotoCount } from "./events";
import type { CalendarOptions } from "./new-event";

/** Draft / applied filters for the event gallery Filter sheet. */
export type GalleryFilters = {
  /** Uploaders to include. Empty means everyone (no people filter). */
  addedByIds: string[];
  /** Inclusive upload-day bounds as YYYY-MM-DD on the event's calendar. Null = open. */
  uploadedFrom: string | null;
  uploadedTo: string | null;
};

/** Which end of the upload-day range is being picked. */
export type UploadedDayField = "uploadedFrom" | "uploadedTo";

export const DEFAULT_GALLERY_FILTERS: GalleryFilters = {
  addedByIds: [],
  uploadedFrom: null,
  uploadedTo: null,
};

/** Active means any narrowing filter. */
export const hasActiveGalleryFilters = (filters: GalleryFilters) =>
  filters.addedByIds.length > 0 || filters.uploadedFrom !== null || filters.uploadedTo !== null;

/**
 * How many photos the gallery holds under these filters, loaded or not.
 * Narrowed to some people, their own counts add up. Narrowed by day, nothing
 * says how many there are, so it is what has loaded.
 */
export const filteredPhotoCount = (
  filters: GalleryFilters,
  loaded: number,
  event: Pick<EventResponseDto, "photoCount"> | null,
  participants: Pick<EventParticipantResponseDto, "userId" | "photoCount">[],
): number => {
  if (filters.uploadedFrom !== null || filters.uploadedTo !== null) return loaded;
  if (filters.addedByIds.length === 0) return eventPhotoCount(loaded, event?.photoCount);
  const theirs = participants.filter((participant) => filters.addedByIds.includes(participant.userId));
  return Math.max(
    loaded,
    theirs.reduce((sum, participant) => sum + participant.photoCount, 0),
  );
};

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

/** Start of `YYYY-MM-DD` on the event's clock, as an ISO instant for createdAfter. */
export const galleryUploadedAfterIso = (day: string | null, timeZone?: string): string | undefined => {
  if (!day) return undefined;
  const date = parseFilterDay(day);
  return startOfDayIn(date.getFullYear(), date.getMonth(), date.getDate(), timeZone).toISOString();
};

/** End of `YYYY-MM-DD` on the event's clock, as an ISO instant for createdBefore. */
export const galleryUploadedBeforeIso = (day: string | null, timeZone?: string): string | undefined => {
  if (!day) return undefined;
  const date = parseFilterDay(day);
  const nextDay = startOfDayIn(date.getFullYear(), date.getMonth(), date.getDate() + 1, timeZone);
  return new Date(nextDay.getTime() - 1).toISOString();
};

/** The days the calendar shades while `field` is being picked: those between From and To, as if `day` were set. */
export const galleryUploadedWindow = (
  { uploadedFrom, uploadedTo }: GalleryFilters,
  field: UploadedDayField,
  day: Date,
): CalendarOptions["window"] => {
  if (field === "uploadedFrom") return { opensAt: day, closesAt: uploadedTo ? parseFilterDay(uploadedTo) : null };
  if (!uploadedFrom) return { opensAt: day, closesAt: null };
  // The calendar shades from the day after `opensAt`, and From itself is in the range.
  const dayBefore = parseFilterDay(uploadedFrom);
  dayBefore.setDate(dayBefore.getDate() - 1);
  return { opensAt: dayBefore, closesAt: day };
};

/** Clamp a picked day so From stays ≤ To when both are set. */
export const clampGalleryUploadedRange = (
  filters: GalleryFilters,
  field: UploadedDayField,
  value: string | null,
): GalleryFilters => {
  const next = { ...filters, [field]: value };
  if (next.uploadedFrom && next.uploadedTo && next.uploadedFrom > next.uploadedTo) {
    if (field === "uploadedFrom") next.uploadedTo = next.uploadedFrom;
    else next.uploadedFrom = next.uploadedTo;
  }
  return next;
};
