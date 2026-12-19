import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  filteredPhotoCount,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  hasActiveGalleryFilters,
  isEveryoneAddedBySelected,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  type GalleryFilters,
} from "./gallery-filters";

test("empty draft means everyone, with no boxes checked", () => {
  expect(isEveryoneAddedBySelected([])).toBe(true);
  expect(isEveryoneAddedBySelected(["user-1"])).toBe(false);
});

test("selectEveryone clears the draft so the filter stays inactive", () => {
  expect(selectEveryoneAddedBy()).toEqual([]);
});

test("toggling people is literal and does not snap back to everyone", () => {
  expect(toggleAddedByPerson([], "user-2")).toEqual(["user-2"]);
  expect(toggleAddedByPerson(["user-1", "user-2"], "user-1")).toEqual(["user-2"]);
  expect(toggleAddedByPerson(["user-2"], "user-2")).toEqual([]);
});

test("hasActiveGalleryFilters is true for people or upload-day bounds", () => {
  expect(hasActiveGalleryFilters(DEFAULT_GALLERY_FILTERS)).toBe(false);
  expect(hasActiveGalleryFilters({ ...DEFAULT_GALLERY_FILTERS, addedByIds: ["user-1"] })).toBe(true);
  expect(hasActiveGalleryFilters({ ...DEFAULT_GALLERY_FILTERS, uploadedFrom: "2026-11-02" })).toBe(true);
});

test("upload-day bounds map to start and end of day in the device timezone", () => {
  expect(galleryUploadedAfterIso(null)).toBeUndefined();
  expect(galleryUploadedBeforeIso(null)).toBeUndefined();

  const after = galleryUploadedAfterIso("2026-11-02")!;
  const before = galleryUploadedBeforeIso("2026-11-02")!;
  const afterDate = new Date(after);
  const beforeDate = new Date(before);

  expect(afterDate.getFullYear()).toBe(2026);
  expect(afterDate.getMonth()).toBe(10);
  expect(afterDate.getDate()).toBe(2);
  expect(afterDate.getHours()).toBe(0);
  expect(afterDate.getMinutes()).toBe(0);

  expect(beforeDate.getFullYear()).toBe(2026);
  expect(beforeDate.getMonth()).toBe(10);
  expect(beforeDate.getDate()).toBe(2);
  expect(beforeDate.getHours()).toBe(23);
  expect(beforeDate.getMinutes()).toBe(59);
  expect(beforeDate.getSeconds()).toBe(59);
  expect(beforeDate.getTime()).toBeGreaterThan(afterDate.getTime());
});

test("clamping keeps From on or before To", () => {
  expect(
    clampGalleryUploadedRange(
      { ...DEFAULT_GALLERY_FILTERS, uploadedFrom: "2026-11-05", uploadedTo: "2026-11-02" },
      "uploadedFrom",
      "2026-11-05",
    ),
  ).toEqual({
    ...DEFAULT_GALLERY_FILTERS,
    uploadedFrom: "2026-11-05",
    uploadedTo: "2026-11-05",
  });
  expect(
    clampGalleryUploadedRange(
      { ...DEFAULT_GALLERY_FILTERS, uploadedFrom: "2026-11-05", uploadedTo: null },
      "uploadedTo",
      "2026-11-01",
    ),
  ).toEqual({
    ...DEFAULT_GALLERY_FILTERS,
    uploadedFrom: "2026-11-01",
    uploadedTo: "2026-11-01",
  });
});

test("the count follows the filters: the event's own, the people's together, or what a day range has loaded", () => {
  const people = [
    { userId: "ada", photoCount: 30 },
    { userId: "grace", photoCount: 12 },
  ];
  const count = (filters: Partial<GalleryFilters>, loaded = 10) =>
    filteredPhotoCount({ ...DEFAULT_GALLERY_FILTERS, ...filters }, loaded, { photoCount: 42 }, people);

  expect(count({})).toBe(42);
  expect(count({ addedByIds: ["ada"] })).toBe(30);
  expect(count({ addedByIds: ["ada", "grace"] })).toBe(42);
  expect(count({ addedByIds: ["grace"] }, 13)).toBe(13);
  expect(count({ uploadedFrom: "2026-10-01" })).toBe(10);
  // One person's photos from some days are not all of that person's photos.
  expect(count({ addedByIds: ["ada"], uploadedFrom: "2026-10-01" })).toBe(10);
});
