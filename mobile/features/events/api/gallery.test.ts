import { buildPhoto } from "../testing/fixtures";
import { DEFAULT_GALLERY_FILTERS } from "../lib/gallery-filters";
import { readAllGalleryPhotos } from "./gallery";

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));

const mockList = jest.fn();
jest.mock("@/lib/api/generated", () => ({
  photosControllerListPhotos: (...args: unknown[]) => mockList(...args),
}));
beforeEach(() => jest.clearAllMocks());

test("bulk enumeration deduplicates photos across page changes and notes when each was signed", async () => {
  const photo = buildPhoto();
  mockList
    .mockResolvedValueOnce({ data: { data: { items: [photo], nextCursor: "page-2" } } })
    .mockResolvedValueOnce({ data: { data: { items: [photo, buildPhoto({ id: "photo-2" })], nextCursor: null } } });
  const before = Date.now();
  const photos = await readAllGalleryPhotos("event-1", new AbortController().signal);
  expect(photos.map((item) => item.photo.id)).toEqual(["photo-1", "photo-2"]);
  expect(photos.every((item) => item.signedAt >= before && item.signedAt <= Date.now())).toBe(true);
});

test("bulk enumeration passes addedById so Save all follows a single-uploader filter", async () => {
  mockList.mockResolvedValue({ data: { data: { items: [buildPhoto()], nextCursor: null } } });
  await readAllGalleryPhotos("event-1", new AbortController().signal, {
    ...DEFAULT_GALLERY_FILTERS,
    addedByIds: ["user-2"],
  });
  expect(mockList).toHaveBeenCalledWith(
    expect.objectContaining({
      path: { eventId: "event-1" },
      query: expect.objectContaining({ addedById: ["user-2"] }),
    }),
  );
});

test("bulk enumeration passes several addedById values to the API", async () => {
  mockList.mockResolvedValue({
    data: {
      data: {
        items: [buildPhoto({ id: "keep", addedById: "user-2" })],
        nextCursor: null,
      },
    },
  });
  const photos = await readAllGalleryPhotos("event-1", new AbortController().signal, {
    ...DEFAULT_GALLERY_FILTERS,
    addedByIds: ["user-2", "user-3"],
  });
  expect(mockList).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({ addedById: ["user-2", "user-3"] }),
    }),
  );
  expect(photos.map((item) => item.photo.id)).toEqual(["keep"]);
});

test("bulk enumeration passes the upload day as the event's day", async () => {
  mockList.mockResolvedValue({ data: { data: { items: [], nextCursor: null } } });
  await readAllGalleryPhotos(
    "event-1",
    new AbortController().signal,
    { ...DEFAULT_GALLERY_FILTERS, uploadedFrom: "2026-07-01", uploadedTo: "2026-07-01" },
    "America/Vancouver",
  );
  expect(mockList).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        createdAfter: "2026-07-01T07:00:00.000Z",
        createdBefore: "2026-07-02T06:59:59.999Z",
      }),
    }),
  );
});

test("a repeated cursor fails instead of running forever or exporting a partial roll", async () => {
  mockList.mockResolvedValue({ data: { data: { items: [buildPhoto()], nextCursor: "repeat" } } });
  await expect(readAllGalleryPhotos("event-1", new AbortController().signal)).rejects.toThrow("Repeated photo cursor");
  expect(mockList).toHaveBeenCalledTimes(2);
});
