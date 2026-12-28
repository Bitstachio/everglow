/* eslint-disable no-restricted-syntax -- Native File/Directory APIs require constructable filesystem test doubles. */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type * as AccountCleared from "@/lib/account-cleared";
import { createApiError } from "@/lib/api/errors";
import { OPEN_ANSWER_MS } from "../lib/events";
import { buildEvent, buildPhoto } from "../testing/fixtures";
import type { EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import type * as WatchCachedPhotos from "./watch-cached-photos";

const RECORD = "file:///cache/cached-photos.json";
/** What is on the phone: the pictures, by the path of their cache key, and the record. */
const mockFiles = new Map<string, string>();
const mockGetCachePath = jest.fn();
const mockClearMemory = jest.fn();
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
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    textSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      if (!mockFiles.delete(this.uri)) throw new Error("no such file");
    }
  }
  return { File, Paths: { cache: "file:///cache" } };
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
    stop = watchCachedPhotos(client, "user-1");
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
const gallery = (...pages: PhotoResponseDto[][]): Gallery => ({
  pages: pages.map((items) => ({ items, nextCursor: null, signedAt: 0 })),
  pageParams: pages.map(() => undefined),
});
const settle = () => jest.advanceTimersByTimeAsync(10_000);

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  mockFiles.clear();
  mockGetCachePath
    .mockReset()
    .mockImplementation(async (key: string) => (mockFiles.has(`file://${pathOf(key)}`) ? pathOf(key) : null));
  mockClearMemory.mockReset().mockResolvedValue(true);

  // Two events whose photos the phone has pictures of, and a cover and a profile picture.
  openApp();
  await events(open("lake"), open("party"));
  for (const id of ["lake", "party"]) {
    photosOf(id).forEach((photo) => putPictures(photo.id));
  }
  // One as the event's page loads it, page by page, the other as a plain list.
  const [newest, ...older] = photosOf("lake");
  await answer(eventsKeys.gallery("lake"), gallery([newest!], older));
  await answer(eventsKeys.photos("party"), photosOf("party"));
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

test("the page of an event that closed doesn't open with its photos again", async () => {
  await answer(eventsKeys.detail("lake"), open("lake"));
  await answer(eventsKeys.detail("party"), open("party"));

  await events(open("lake", { galleryState: "CLOSED" }), open("party"));

  expect(client.getQueryData(eventsKeys.gallery("lake"))).toBeUndefined();
  expect(client.getQueryData(eventsKeys.detail("lake"))).toMatchObject({ galleryState: "CLOSED" });
  // A suspended one may be back by the time its page opens, so it asks again.
  expect(client.getQueryState(eventsKeys.detail("lake"))?.isInvalidated).toBe(true);
  expect(client.getQueryData(eventsKeys.photos("party"))).toHaveLength(3);
  expect(client.getQueryData(eventsKeys.detail("party"))).toMatchObject({ galleryState: "OPEN" });
});

test.each([
  ["closed", { galleryState: "CLOSED" }],
  ["suspended", { status: "SUSPENDED" }],
] as const)("an older list that says %s doesn't stay on an open page, or take its pictures", async (_, before) => {
  let answerList = (_list: EventResponseDto[]) => {};
  const list = client.fetchQuery({
    queryKey: eventsKeys.list("user-1"),
    queryFn: () => new Promise<EventResponseDto[]>((resolve) => (answerList = resolve)),
    staleTime: 0,
  });
  // The page asks later than Home, and is answered first.
  const askEvent = jest.fn(async () => open("lake"));
  const page = new QueryObserver(client, { queryKey: eventsKeys.detail("lake"), queryFn: askEvent, staleTime: 60_000 });
  const closePage = page.subscribe(() => {});
  await jest.advanceTimersByTimeAsync(0);
  expect(askEvent).toHaveBeenCalledTimes(1);

  answerList([open("lake", before), open("party")]);
  await list;
  await settle();

  expect(askEvent).toHaveBeenCalledTimes(2);
  expect(page.getCurrentResult().data).toMatchObject({ galleryState: "OPEN", status: "ACTIVE" });
  expect(picturesOf("lake")).toHaveLength(9);
  closePage();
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

test("on an iPhone the blurred pictures from the reports go too", async () => {
  // As the library names them on disk for a blur of 24 and of 40.
  const blurred = ["thumbnail-SDImageBlurTransformer(12.000000)", "display-SDImageBlurTransformer(20.000000)"].map(
    (name) => `file://${pathOf(`photo:lake-2:${name}`)}`,
  );
  blurred.forEach((path) => mockFiles.set(path, "picture"));
  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
  await settle();

  expectOnlyLakeGone();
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
  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
  closeApp();
  expect(picturesOf("lake")).toHaveLength(9);

  openApp();
  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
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

test("coming back to the app after the closing time, an answer that it is still open wins", async () => {
  jest.setSystemTime(Date.parse("2026-10-21T12:00:00.000Z"));
  mockAppStateChanged("active");
  await jest.advanceTimersByTimeAsync(300);
  const later = { galleryClosesAt: "2026-11-20T15:30:00.000Z" };
  await events(open("lake", later), open("party", later));
  await settle();
  expect(pictures()).toHaveLength(20);

  // Coming back once more, the new closing time counts.
  mockAppStateChanged("active");
  await settle();
  expect(pictures()).toHaveLength(20);
});

test("the same when the app starts, with an answer that takes a while", async () => {
  closeApp();
  jest.setSystemTime(Date.parse("2026-10-21T12:00:00.000Z"));
  openApp();
  await jest.advanceTimersByTimeAsync(4000);
  await events(open("lake", { galleryClosesAt: "2026-11-20T15:30:00.000Z" }));
  await settle();

  expect(picturesOf("lake")).toHaveLength(9);
  expect(picturesOf("party")).toEqual([]);
});

describe("on a phone whose clock is ahead, once it is past the closing time", () => {
  const AHEAD = Date.parse("2026-10-20T16:00:00.000Z");

  test("an answer that the event is open, before the look at the clock, keeps its pictures", async () => {
    closeApp();
    jest.setSystemTime(AHEAD);
    openApp();
    await jest.advanceTimersByTimeAsync(1000);
    await events(open("lake"), open("party"));
    await settle();
    expect(pictures()).toHaveLength(20);
  });

  test("coming back soon after such an answer keeps them, and long after it doesn't", async () => {
    jest.setSystemTime(AHEAD);
    await events(open("lake"), open("party"));
    await jest.advanceTimersByTimeAsync(20_000);
    mockAppStateChanged("active");
    await settle();
    expect(pictures()).toHaveLength(20);

    await jest.advanceTimersByTimeAsync(OPEN_ANSWER_MS);
    mockAppStateChanged("active");
    await settle();
    expect(picturesOf("lake")).toEqual([]);
  });
});

test("a suspended event that is restored in time keeps its pictures", async () => {
  await events(open("lake", { status: "SUSPENDED" }), open("party"));
  await jest.advanceTimersByTimeAsync(1000);
  await answer(eventsKeys.detail("lake"), open("lake"));
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("an answer that it is open counts until the moment a picture is deleted", async () => {
  await events(open("lake", { galleryState: "CLOSED" }), open("party"));
  mockGetCachePath.mockImplementationOnce(async (key: string) => {
    await answer(eventsKeys.detail("lake"), open("lake"));
    return pathOf(key);
  });
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("only the API's answers count, not an older one the app changes itself", async () => {
  await answer(eventsKeys.detail("lake"), open("lake", { status: "SUSPENDED" }));
  await events(open("lake"), open("party"));
  client.setQueryData<EventResponseDto>(eventsKeys.detail("lake"), (event) => event && { ...event, photoCount: 2 });
  await settle();

  expect(pictures()).toHaveLength(20);
});

test("an event someone left goes at its closing time: a list without it may be an older one", async () => {
  await events(open("party"));
  await settle();
  expect(pictures()).toHaveLength(20);

  await events(open("party", { galleryClosesAt: "2026-11-20T15:30:00.000Z" }));
  jest.setSystemTime(Date.parse("2026-10-21T12:00:00.000Z"));
  mockAppStateChanged("active");
  await settle();
  expectOnlyLakeGone();
});

test("a record that can't be read starts over", async () => {
  closeApp();
  mockFiles.set(RECORD, "{");
  openApp();
  await answer(eventsKeys.photos("lake"), photosOf("lake"));
  await answer(eventsKeys.detail("lake"), open("lake", { galleryState: "CLOSED" }));
  await settle();

  expectOnlyLakeGone();
});

test("signing out stops the clean-up, and the record isn't written again", async () => {
  await events(open("lake", { galleryState: "CLOSED" }), open("party", { galleryClosesAt: null }));
  // `clearImageCaches` deletes it with the pictures.
  expect(mockFiles.delete(RECORD)).toBe(true);
  clearAccount();
  await settle();

  expect(mockFiles.has(RECORD)).toBe(false);
  expect(mockGetCachePath).not.toHaveBeenCalled();
});
