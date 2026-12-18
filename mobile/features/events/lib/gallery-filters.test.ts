import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  galleryUploadedWindow,
  hasActiveGalleryFilters,
  isEveryoneAddedBySelected,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
} from "./gallery-filters";
import { calendarMonth } from "./new-event";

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

test("the calendar shades the days between From and To, whichever is being picked", () => {
  const filters = { ...DEFAULT_GALLERY_FILTERS, uploadedFrom: "2026-11-03", uploadedTo: "2026-11-06" };
  const shaded = (draft: typeof filters, field: "uploadedFrom" | "uploadedTo", selected: Date) =>
    calendarMonth(new Date(2026, 10, 1), {
      selected,
      window: galleryUploadedWindow(draft, field, selected),
      earliest: new Date(2026, 10, 1),
      latest: new Date(2026, 10, 30),
    })
      .filter((day) => day.state === "window")
      .map((day) => day.date?.getDate());

  expect(shaded(filters, "uploadedFrom", new Date(2026, 10, 3))).toEqual([4, 5, 6]);
  expect(shaded(filters, "uploadedTo", new Date(2026, 10, 6))).toEqual([3, 4, 5]);
  // Past the other end, setting the day moves that end along, so nothing lies between them.
  expect(shaded(filters, "uploadedFrom", new Date(2026, 10, 9))).toEqual([]);
  expect(shaded(filters, "uploadedTo", new Date(2026, 10, 1))).toEqual([]);
  expect(galleryUploadedWindow(DEFAULT_GALLERY_FILTERS, "uploadedTo", new Date(2026, 10, 6)).closesAt).toBeNull();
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
