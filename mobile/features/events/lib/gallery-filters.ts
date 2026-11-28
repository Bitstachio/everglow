/** Draft / applied filters for the event gallery Filter sheet. */

export type GalleryFilters = {
  /** Uploaders to include. Empty means everyone. */
  addedByIds: string[];
};

export const DEFAULT_GALLERY_FILTERS: GalleryFilters = {
  addedByIds: [],
};

export const toggleGalleryFilterValue = <T extends string>(values: T[], value: T): T[] =>
  values.includes(value) ? values.filter((current) => current !== value) : [...values, value];

/** Active means any narrowing filter — more sections can light the control later. */
export const hasActiveGalleryFilters = (filters: GalleryFilters) => filters.addedByIds.length > 0;

/** Stable key segment for gallery query caches. */
export const galleryFilterKey = (filters: GalleryFilters) =>
  filters.addedByIds.length === 0 ? null : [...filters.addedByIds].sort().join(",");
