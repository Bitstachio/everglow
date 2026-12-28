import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  filteredPhotoCount,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  galleryUploadedWindow,
  hasActiveGalleryFilters,
  isEveryoneAddedBySelected,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  type GalleryFilters,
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

test("upload-day bounds are the event's day, also when its clocks change", () => {
  expect(galleryUploadedAfterIso(null, "America/Halifax")).toBeUndefined();
  expect(galleryUploadedBeforeIso(null, "America/Halifax")).toBeUndefined();

  const day = (value: string, timeZone: string) => [
    galleryUploadedAfterIso(value, timeZone),
    galleryUploadedBeforeIso(value, timeZone),
  ];
  expect(day("2026-07-01", "America/Halifax")).toEqual(["2026-07-01T03:00:00.000Z", "2026-07-02T02:59:59.999Z"]);
  expect(day("2026-07-01", "America/St_Johns")).toEqual(["2026-07-01T02:30:00.000Z", "2026-07-02T02:29:59.999Z"]);
  expect(day("2026-03-08", "America/Toronto")).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-09T03:59:59.999Z"]);
  expect(day("2026-11-01", "America/Toronto")).toEqual(["2026-11-01T04:00:00.000Z", "2026-11-02T04:59:59.999Z"]);
});

test("without the event's time zone the bounds are the phone's day", () => {
  expect(galleryUploadedAfterIso("2026-11-02")).toBe(new Date(2026, 10, 2).toISOString());
  expect(galleryUploadedBeforeIso("2026-11-02")).toBe(new Date(2026, 10, 2, 23, 59, 59, 999).toISOString());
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
  expect(galleryUploadedWindow(DEFAULT_GALLERY_FILTERS, "uploadedTo", new Date(2026, 10, 6))?.closesAt).toBeNull();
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
