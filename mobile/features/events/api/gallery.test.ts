import { QueryClient } from "@tanstack/react-query";
import { buildPhoto } from "../testing/fixtures";
import { DEFAULT_GALLERY_FILTERS } from "../lib/gallery-filters";
import { keepHeldPhotos, readAllGalleryPhotos } from "./gallery";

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
  const photos = await readAllGalleryPhotos(new QueryClient(), "event-1", new AbortController().signal);
  expect(photos.map((item) => item.photo.id)).toEqual(["photo-1", "photo-2"]);
  expect(photos.every((item) => item.signedAt >= before && item.signedAt <= Date.now())).toBe(true);
});

test("bulk enumeration passes addedById so Save all follows a single-uploader filter", async () => {
  mockList.mockResolvedValue({ data: { data: { items: [buildPhoto()], nextCursor: null } } });
  await readAllGalleryPhotos(new QueryClient(), "event-1", new AbortController().signal, {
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
  const photos = await readAllGalleryPhotos(new QueryClient(), "event-1", new AbortController().signal, {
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
    new QueryClient(),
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
  await expect(readAllGalleryPhotos(new QueryClient(), "event-1", new AbortController().signal)).rejects.toThrow(
    "Repeated photo cursor",
  );
  expect(mockList).toHaveBeenCalledTimes(2);
});

describe("reading the list again", () => {
  const MINUTE = 60_000;
  const signed = (id: string, signature: string, overrides = {}) =>
    buildPhoto({
      id,
      url: `https://cdn/${id}?${signature}`,
      thumbnailUrl: `https://cdn/${id}-t?${signature}`,
      displayUrl: `https://cdn/${id}-d?${signature}`,
      ...overrides,
    });
  const page = (items: ReturnType<typeof buildPhoto>[], signedAt: number) => ({ items, nextCursor: null, signedAt });

  test("a photo keeps its link while that has long to live, and the page says how old the oldest is", () => {
    const held = signed("a", "old");
    const gallery = { pages: [page([held], 0)], pageParams: [undefined] };
    const read = page([signed("new", "new"), signed("a", "new")], 4 * MINUTE);
    const kept = keepHeldPhotos(read, gallery, 4 * MINUTE);
    expect(kept.items[1]).toBe(held);
    expect(kept.items[0]!.url).toBe("https://cdn/new?new");
    expect(kept.signedAt).toBe(0);
  });

  test("an older link is replaced, and so is a photo that changed", () => {
    const gallery = {
      pages: [page([signed("a", "old", { thumbnailUrl: "" }), signed("b", "old")], 0)],
      pageParams: [undefined],
    };
    const read = page([signed("a", "new"), signed("b", "new")], 6 * MINUTE);
    expect(keepHeldPhotos(read, gallery, 6 * MINUTE)).toEqual(read);
    // Its thumbnail has been written since.
    expect(keepHeldPhotos(read, gallery, MINUTE).items[0]!.thumbnailUrl).toBe("https://cdn/a-t?new");
  });

  test("a photo that gains a link is replaced, whatever the link is called", () => {
    const gallery = { pages: [page([signed("a", "old", { displayUrl: null })], 0)], pageParams: [undefined] };
    const withScreenLink = signed("a", "new", { displayUrl: "https://cdn/a-d?new" });
    const read = page([withScreenLink], MINUTE);
    expect(keepHeldPhotos(read, gallery, MINUTE).items[0]).toBe(withScreenLink);
  });
});
