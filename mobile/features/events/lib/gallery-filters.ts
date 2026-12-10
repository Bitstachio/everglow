import { parseFilterDay } from "../utils";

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

/** Clamp a picked day so From stays ≤ To when both are set. */
export const clampGalleryUploadedRange = (
  filters: GalleryFilters,
  field: "uploadedFrom" | "uploadedTo",
  value: string | null,
): GalleryFilters => {
  const next = { ...filters, [field]: value };
  if (next.uploadedFrom && next.uploadedTo && next.uploadedFrom > next.uploadedTo) {
    if (field === "uploadedFrom") next.uploadedTo = next.uploadedFrom;
    else next.uploadedFrom = next.uploadedTo;
  }
  return next;
};
