import { parseFilterDay } from "../utils";

/** Draft / applied filters for the event gallery Filter sheet. */
export type GalleryFilters = {
  /** Uploaders to include. Empty means everyone. */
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

/**
 * Who the checklist shows as checked. Empty draft = every current uploader
 * (Everyone), not "nobody".
 */
export const selectedAddedByIds = (draftIds: string[], uploaderIds: string[]) =>
  draftIds.length === 0 ? uploaderIds : draftIds;

export const isEveryoneAddedBySelected = (draftIds: string[], uploaderIds: string[]) =>
  draftIds.length === 0 ||
  (uploaderIds.length > 0 && uploaderIds.every((id) => draftIds.includes(id)));

/** Everyone clears the draft so the people filter stays inactive. */
export const selectEveryoneAddedBy = (): string[] => [];

/**
 * Toggle one person against the Everyone semantics: starting from an empty
 * draft means "all checked", so the first uncheck leaves everyone else.
 * Checking the last missing person (or unchecking the last one) returns to [].
 */
export const toggleAddedByPerson = (draftIds: string[], uploaderIds: string[], userId: string): string[] => {
  const selected = new Set(selectedAddedByIds(draftIds, uploaderIds));
  if (selected.has(userId)) selected.delete(userId);
  else selected.add(userId);
  if (selected.size === 0 || (uploaderIds.length > 0 && uploaderIds.every((id) => selected.has(id)))) {
    return [];
  }
  return uploaderIds.filter((id) => selected.has(id));
};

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
