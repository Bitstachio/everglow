import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  hasActiveGalleryFilters,
  isEveryoneAddedBySelected,
  selectEveryoneAddedBy,
  selectedAddedByIds,
  toggleAddedByPerson,
} from "./gallery-filters";

const uploaders = ["user-1", "user-2", "user-3"];

test("empty draft means every uploader is selected", () => {
  expect(selectedAddedByIds([], uploaders)).toEqual(uploaders);
  expect(isEveryoneAddedBySelected([], uploaders)).toBe(true);
  expect(isEveryoneAddedBySelected(["user-1", "user-2"], uploaders)).toBe(false);
});

test("selectEveryone clears the draft so the filter stays inactive", () => {
  expect(selectEveryoneAddedBy()).toEqual([]);
});

test("unchecking one person from everyone leaves the rest", () => {
  expect(toggleAddedByPerson([], uploaders, "user-2")).toEqual(["user-1", "user-3"]);
});

test("checking the last missing person returns to everyone", () => {
  expect(toggleAddedByPerson(["user-1", "user-2"], uploaders, "user-3")).toEqual([]);
});

test("unchecking the only remaining person returns to everyone", () => {
  expect(toggleAddedByPerson(["user-1"], uploaders, "user-1")).toEqual([]);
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
