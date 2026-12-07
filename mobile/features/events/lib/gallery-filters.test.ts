import {
  DEFAULT_GALLERY_FILTERS,
  galleryDayChoice,
  galleryRelativeDay,
  galleryUploadDayList,
  galleryUploadDays,
  galleryUploadedAfterIso,
  galleryUploadedBeforeIso,
  galleryUploadedDay,
  hasActiveGalleryFilters,
  isGalleryUploadDay,
  isEveryoneAddedBySelected,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  withGalleryUploadedDay,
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

const at = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour);

test("upload days run from the opening day through today while the gallery is open", () => {
  const days = galleryUploadDays(
    at(2026, 12, 3, 0).toISOString(),
    at(2026, 12, 17, 23).toISOString(),
    at(2026, 12, 5, 15),
  );
  expect(days).toEqual({ first: at(2026, 12, 3, 0), last: at(2026, 12, 5, 0) });
});

test("upload days stop on the closing day once the gallery has closed", () => {
  const days = galleryUploadDays(
    at(2026, 11, 20, 0).toISOString(),
    at(2026, 11, 22, 23).toISOString(),
    at(2026, 12, 5, 15),
  );
  expect(days).toEqual({ first: at(2026, 11, 20, 0), last: at(2026, 11, 22, 0) });
});

test("there are no upload days before the gallery opens", () => {
  expect(galleryUploadDays(at(2026, 12, 9, 0).toISOString(), null, at(2026, 12, 5, 15))).toBeNull();
});

test("a day counts as an upload day only inside the window", () => {
  const days = { first: at(2026, 12, 3, 0), last: at(2026, 12, 5, 0) };
  expect(isGalleryUploadDay(at(2026, 12, 3, 23), days)).toBe(true);
  expect(isGalleryUploadDay(at(2026, 12, 5, 8), days)).toBe(true);
  expect(isGalleryUploadDay(at(2026, 12, 2, 23), days)).toBe(false);
  expect(isGalleryUploadDay(at(2026, 12, 6, 0), days)).toBe(false);
  expect(isGalleryUploadDay(at(2026, 12, 4), null)).toBe(false);
});

test("one upload day sets both bounds, and null clears them", () => {
  const oneDay = withGalleryUploadedDay({ ...DEFAULT_GALLERY_FILTERS, addedByIds: ["user-1"] }, "2026-12-04");
  expect(oneDay).toEqual({ addedByIds: ["user-1"], uploadedFrom: "2026-12-04", uploadedTo: "2026-12-04" });
  expect(galleryUploadedDay(oneDay)).toBe("2026-12-04");
  expect(withGalleryUploadedDay(oneDay, null)).toEqual({ ...DEFAULT_GALLERY_FILTERS, addedByIds: ["user-1"] });
  expect(galleryUploadedDay(DEFAULT_GALLERY_FILTERS)).toBeNull();
});

test("the chip follows the day: any time, today, yesterday, or a picked day", () => {
  const now = at(2026, 12, 5, 15);
  const on = (day: string) => withGalleryUploadedDay(DEFAULT_GALLERY_FILTERS, day);
  expect(galleryDayChoice(DEFAULT_GALLERY_FILTERS, now)).toBe("any");
  expect(galleryDayChoice(on("2026-12-05"), now)).toBe("today");
  expect(galleryDayChoice(on("2026-12-04"), now)).toBe("yesterday");
  expect(galleryDayChoice(on("2026-12-03"), now)).toBe("day");
});

test("yesterday crosses a month boundary", () => {
  expect(galleryDayChoice(withGalleryUploadedDay(DEFAULT_GALLERY_FILTERS, "2026-11-30"), at(2026, 12, 1, 9))).toBe(
    "yesterday",
  );
});

test("the day list runs from the most recent upload day back to the opening day", () => {
  expect(galleryUploadDayList({ first: at(2026, 11, 29, 0), last: at(2026, 12, 2, 0) })).toEqual([
    "2026-12-02",
    "2026-12-01",
    "2026-11-30",
    "2026-11-29",
  ]);
  expect(galleryUploadDayList({ first: at(2026, 12, 5, 0), last: at(2026, 12, 5, 0) })).toEqual(["2026-12-05"]);
});

test("a day is named today or yesterday only when it is one", () => {
  const now = at(2026, 12, 1, 9);
  expect(galleryRelativeDay("2026-12-01", now)).toBe("today");
  expect(galleryRelativeDay("2026-11-30", now)).toBe("yesterday");
  expect(galleryRelativeDay("2026-11-29", now)).toBeNull();
  expect(galleryRelativeDay("2026-12-02", now)).toBeNull();
});
