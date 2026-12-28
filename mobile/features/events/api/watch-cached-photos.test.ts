/* eslint-disable no-restricted-syntax -- Native File/Directory APIs require constructable filesystem test doubles. */
import { QueryClient } from "@tanstack/react-query";
import type * as AccountCleared from "@/lib/account-cleared";
import { createApiError } from "@/lib/api/errors";
import { buildEvent, buildPhoto } from "../testing/fixtures";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import type * as WatchCachedPhotos from "./watch-cached-photos";

const RECORD = "file:///cache/photos/cached.json";
/** What is on the phone: the pictures, by the path of their cache key, and the record. */
const mockFiles = new Map<string, string>();
const mockGetCachePath = jest.fn();
const mockClearMemory = jest.fn();
let mockUndeletable: string | null = null;
let mockAppStateChanged: (state: string) => void = () => {};

jest.mock("react-native/Libraries/AppState/AppState", () => ({
  __esModule: true,
  default: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      mockAppStateChanged = listener;
      return { remove: () => {} };
    },
  },
}));
jest.mock("expo-image", () => ({
  Image: {
    getCachePathAsync: (key: string) => mockGetCachePath(key),
    clearMemoryCache: () => mockClearMemory(),
  },
}));
jest.mock("expo-file-system", () => {
  const join = (parts: ({ uri: string } | string)[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class File {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    textSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      if (this.uri === mockUndeletable) throw new Error("busy");
      mockFiles.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = join(parts);
    }
    create() {}
  }
  return { File, Directory, Paths: { cache: "file:///cache" } };
});
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({}));

const NOW = Date.parse("2026-10-01T12:00:00.000Z");
const CLOSES_AT = "2026-10-20T15:30:00.000Z";

const open = (id: string, overrides: Partial<EventResponseDto> = {}) =>
  buildEvent({ id, galleryClosesAt: CLOSES_AT, ...overrides });
/** Three photos of an event, the newest first, as the API lists them. */
const photosOf = (eventId: string) =>
  [3, 2, 1].map((day) => buildPhoto({ id: `${eventId}-${day}`, eventId, createdAt: `2026-09-2${day}T12:00:00.000Z` }));

const pathOf = (key: string) => `/images/${key}`;
const putPictures = (photoId: string) =>
  ["thumbnail", "display", "original"].forEach((size) =>
    mockFiles.set(`file://${pathOf(`photo:${photoId}:${size}`)}`, "picture"),
  );
const pictures = () => [...mockFiles.keys()].filter((path) => path.startsWith("file:///images/"));
const picturesOf = (eventId: string) => pictures().filter((path) => path.includes(`photo:${eventId}-`));

let client: QueryClient;
let stop: () => void;
let clearAccount: () => void;

/** The app opens: nothing in memory, only what is on the phone. */
const openApp = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  jest.isolateModules(() => {
    const { watchCachedPhotos } = jest.requireActual<typeof WatchCachedPhotos>("./watch-cached-photos");
    const { runAccountCleared } = jest.requireActual<typeof AccountCleared>("@/lib/account-cleared");
    stop = watchCachedPhotos(client);
    clearAccount = () => runAccountCleared("signedOut");
  });
};
const closeApp = () => {
  stop();
  client.clear();
  jest.clearAllTimers();
};

const answer = (queryKey: readonly unknown[], data: unknown) =>
  client.fetchQuery({ queryKey, queryFn: () => data, staleTime: 0 });
const refuse = (queryKey: readonly unknown[], status: number, code: string) =>
  client
    .fetchQuery({ queryKey, queryFn: () => Promise.reject(createApiError(code, { status, code })), staleTime: 0 })
    .catch(() => {});
const events = (...list: EventResponseDto[]) => answer(eventsKeys.list("user-1"), list);
const page = (items: PhotoResponseDto[], nextCursor: string | null = null): Gallery => ({
  pages: [{ items, nextCursor, signedAt: 0 }],
  pageParams: [undefined],
});
const settle = () => jest.advanceTimersByTimeAsync(10_000);

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  mockFiles.clear();
  mockUndeletable = null;
  mockGetCachePath
    .mockReset()
    .mockImplementation(async (key: string) => (mockFiles.has(`file://${pathOf(key)}`) ? pathOf(key) : null));
  mockClearMemory.mockReset().mockResolvedValue(true);

  // Two events whose photos the phone has pictures of, and a cover and a profile picture.
  openApp();
  await events(open("lake"), open("party"));
  for (const id of ["lake", "party"]) {
    await answer(eventsKeys.photos(id), photosOf(id));
    photosOf(id).forEach((photo) => putPictures(photo.id));
  }
  mockFiles.set("file:///images/cover:lake", "picture");
  mockFiles.set("file:///images/avatar:user-1", "picture");
  await settle();
});

afterEach(() => {
  closeApp();
  jest.useRealTimers();
});

const expectOnlyLakeGone = () => {
  expect(picturesOf("lake")).toEqual([]);
  expect(picturesOf("party")).toHaveLength(9);
  expect(mockFiles.has("file:///images/cover:lake")).toBe(true);
  expect(mockFiles.has("file:///images/avatar:user-1")).toBe(true);
};

test("nothing goes while both events are open", async () => {
  await events(open("lake"), open("party"));
  await settle();

  expect(pictures()).toHaveLength(20);
  expect(mockClearMemory).not.toHaveBeenCalled();
});

test("an event that closed takes its pictures with it, from disk and memory, and nothing else", async () => {
  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
  await settle();

  expectOnlyLakeGone();
  expect(mockClearMemory).toHaveBeenCalledTimes(1);
});

test("the event's own page can be the first to learn that it closed", async () => {
  await answer(eventsKeys.detail("lake"), open("lake", { galleryState: "CLOSED" }));
  await settle();

  expectOnlyLakeGone();
});

test("a suspended event's pictures go: the app hides them", async () => {
  await events(open("lake", { status: "SUSPENDED" }), open("party"));
  await settle();

  expectOnlyLakeGone();
});

test("an event under review keeps its pictures, and so does one that ended early until it closes", async () => {
  const endedEarly = open("party", {
    deactivatedAt: "2026-10-01T11:00:00.000Z",
    galleryClosesAt: "2026-10-02T23:59:59.000Z",
  });
  await events(open("lake", { status: "UNDER_REVIEW" }), endedEarly);
  await settle();
  expect(pictures()).toHaveLength(20);

  // Offline from here on, until after the new closing time.
  closeApp();
  jest.setSystemTime(Date.parse("2026-10-03T08:00:00.000Z"));
  openApp();
  await settle();
  expect(picturesOf("party")).toEqual([]);
  expect(picturesOf("lake")).toHaveLength(9);
});

test("leaving an event, or its deletion, takes it off the list, and its pictures go", async () => {
  await events(open("party"));
  await settle();

  expectOnlyLakeGone();
});

test.each([
  ["removed from the", 403, "FORBIDDEN"],
  ["opening a deleted", 404, "NOT_FOUND"],
])("someone %s event: its pictures go", async (_, status, code) => {
  await refuse(eventsKeys.detail("lake"), status, code);
  await settle();

  expectOnlyLakeGone();
});

test("no connection or a server error says nothing about the photos", async () => {
  await refuse(eventsKeys.detail("lake"), 500, "INTERNAL");
  await refuse(eventsKeys.photos("lake"), 0, "OFFLINE");
  await refuse(eventsKeys.list("user-1"), 503, "UNAVAILABLE");
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("one photo that was deleted or hidden takes only its own pictures", async () => {
  const [newest, , oldest] = photosOf("lake");
  await answer(eventsKeys.photos("lake"), [newest, oldest]);
  await settle();

  expect(picturesOf("lake")).toHaveLength(6);
  expect(picturesOf("lake").some((path) => path.includes("lake-2"))).toBe(false);
  expect(picturesOf("party")).toHaveLength(9);
});

test("on an iPhone the blurred pictures from the reports go too", async () => {
  const blurred = `file://${pathOf("photo:lake-2:thumbnail-SDImageBlurTransformer(24.000000)")}`;
  mockFiles.set(blurred, "picture");
  await events(open("party"));
  await settle();

  expect(mockFiles.has(blurred)).toBe(false);
});

test("photos beyond the last page that loaded, or outside the filter, stay", async () => {
  const [newest, middle] = photosOf("lake");
  await answer(eventsKeys.gallery("lake"), page([newest!, middle!], "more"));
  await answer(eventsKeys.gallery("lake", { addedByIds: ["user-2"] }), page([]));
  await settle();
  expect(picturesOf("lake")).toHaveLength(9);

  // Between those that loaded, a missing photo is gone.
  await answer(eventsKeys.gallery("lake"), page([middle!], "more"));
  await settle();
  expect(picturesOf("lake")).toHaveLength(6);
});

test("an event that closed while the app was closed is cleaned up when the list is read next", async () => {
  closeApp();
  openApp();
  await settle();
  expect(pictures()).toHaveLength(20);

  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
  await settle();
  expectOnlyLakeGone();
});

test("the app closing before the pictures were deleted only puts it off", async () => {
  await events(open("party"));
  closeApp();
  expect(picturesOf("lake")).toHaveLength(9);

  openApp();
  await events(open("party"));
  await settle();
  expectOnlyLakeGone();
});

test("offline after the closing time, the phone's clock is enough, at the start and on coming back", async () => {
  await events(open("lake", { galleryClosesAt: "2026-10-05T12:00:00.000Z" }), open("party"));
  await settle();
  closeApp();
  jest.setSystemTime(Date.parse("2026-10-06T12:00:00.000Z"));
  openApp();
  // Opening the app comes first.
  expect(mockGetCachePath).not.toHaveBeenCalled();
  await settle();
  expectOnlyLakeGone();

  jest.setSystemTime(Date.parse("2026-10-21T12:00:00.000Z"));
  mockAppStateChanged("active");
  await settle();
  expect(picturesOf("party")).toEqual([]);
});

test("a photo that is back before its pictures are deleted keeps them", async () => {
  await answer(eventsKeys.photos("lake"), []);
  await answer(eventsKeys.photos("lake"), photosOf("lake"));
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("a picture that can't be deleted is left until the app next learns it is gone, without trying again by itself", async () => {
  mockUndeletable = `file://${pathOf("photo:lake-2:display")}`;
  await events(open("party"));
  await settle();
  expect(picturesOf("lake")).toHaveLength(1);

  mockGetCachePath.mockClear();
  mockUndeletable = null;
  await settle();
  expect(mockGetCachePath).not.toHaveBeenCalled();

  await events(open("party"));
  await settle();
  expectOnlyLakeGone();
});

test("a record that can't be read starts over", async () => {
  closeApp();
  mockFiles.set(RECORD, "{");
  openApp();
  await events(open("party"));
  await answer(eventsKeys.photos("party"), []);
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("signing out forgets which photos were here and stops cleaning up", async () => {
  expect(mockFiles.has(RECORD)).toBe(true);
  await events(open("party"));
  clearAccount();
  await settle();

  expect(mockFiles.has(RECORD)).toBe(false);
  expect(mockGetCachePath).not.toHaveBeenCalled();
});
