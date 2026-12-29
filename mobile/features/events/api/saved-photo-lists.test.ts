/* eslint-disable no-restricted-syntax -- Native File/Directory APIs require constructable filesystem test doubles. */
import { InfiniteQueryObserver, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import type * as AccountCleared from "@/lib/account-cleared";
import type * as ApiChanges from "@/lib/api/changes";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { clearImageCaches } from "@/lib/image-cache";
import { savedLink } from "@/lib/saved-link";
import { SAVED_LIST_LIFETIME_MS, savedPhotoList } from "../lib/saved-photo-lists";
import { buildEvent, buildPhoto } from "../testing/fixtures";
import type { EventResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import type * as WatchCachedPhotos from "./watch-cached-photos";

/** What is on the phone: each file's text, and when it was written. */
const mockFiles = new Map<string, { text: string; time: number }>();
const mockReads = jest.fn();
let mockDiskFull = false;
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
    getCachePathAsync: async () => null,
    clearMemoryCache: async () => true,
    clearDiskCache: async () => true,
  },
}));
jest.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get modificationTime() {
      return mockFiles.get(this.uri)?.time ?? null;
    }
    write(text: string) {
      if (mockDiskFull) throw new Error("no space left");
      mockFiles.set(this.uri, { text, time: Date.now() });
    }
    textSync() {
      mockReads(this.name);
      return mockFiles.get(this.uri)!.text;
    }
    delete() {
      if (!mockFiles.delete(this.uri)) throw new Error("no such file");
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    create() {}
    list() {
      return [...mockFiles.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri));
    }
    delete() {
      this.list().forEach((file) => file.delete());
    }
  }
  return { File, Directory, Paths: { cache: "file:///cache" } };
});
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({}));

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-10-01T12:00:00.000Z");
const CLOSES_AT = "2026-10-20T15:30:00.000Z";
const LAKE = "file:///cache/photo-lists/lake.json";

const open = (id: string, overrides: Partial<EventResponseDto> = {}) =>
  buildEvent({ id, galleryClosesAt: CLOSES_AT, ...overrides });
/** Photos of an event, the newest first, as the API lists them. */
const photosOf = (eventId: string, count = 3) =>
  Array.from({ length: count }, (_, index) => buildPhoto({ id: `${eventId}-${count - index}`, eventId }));
const listOf = (eventId: string, photos = photosOf(eventId), nextCursor: string | null = null): Gallery => ({
  pages: [{ items: photos, nextCursor, signedAt: Date.now() }],
  pageParams: [undefined],
});

let client: QueryClient;
let stop: () => void;
let accountCleared: typeof AccountCleared;
let apiChanges: typeof ApiChanges;

/** The app opens: nothing in memory, only what is on the phone. */
const openApp = (userId = "user-1") => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  jest.isolateModules(() => {
    const { watchCachedPhotos } = jest.requireActual<typeof WatchCachedPhotos>("./watch-cached-photos");
    accountCleared = jest.requireActual<typeof AccountCleared>("@/lib/account-cleared");
    apiChanges = jest.requireActual<typeof ApiChanges>("@/lib/api/changes");
    stop = watchCachedPhotos(client, userId);
  });
};
const closeApp = () => {
  stop();
  client.clear();
  jest.clearAllTimers();
};
const settle = () => jest.advanceTimersByTimeAsync(10_000);
/** Closed and opened again `later`, with no network. */
const reopen = async (later = 0) => {
  await settle();
  // Clearing the timers sets the clock back too.
  const now = Date.now() + later;
  closeApp();
  jest.setSystemTime(now);
  openApp();
};

const answer = (queryKey: readonly unknown[], data: unknown) =>
  client.fetchQuery({ queryKey, queryFn: () => data, staleTime: 0 });
const fail = (queryKey: readonly unknown[], error: Error) =>
  client.fetchQuery({ queryKey, queryFn: () => Promise.reject(error), staleTime: 0 }).catch(() => {});
const refuse = (queryKey: readonly unknown[], status: number, code: string) =>
  fail(queryKey, createApiError(code, { status, code }));
/** The app sends a change, and it is over, as the API client tells it. */
const change = (request: string) => apiChanges.runApiChange(request)();
const events = (...list: EventResponseDto[]) => answer(eventsKeys.list("user-1"), list);
const read = (id: string, gallery = listOf(id), filters = {}) => answer(eventsKeys.gallery(id, filters), gallery);

/** What the event opens with offline. */
const saved = (id: string, userId = "user-1") => {
  onlineManager.setOnline(false);
  const list = savedPhotoList(id, userId);
  onlineManager.setOnline(true);
  return list?.pages.flatMap(({ items }) => items.map((item) => item.id));
};
const lake = ["lake-3", "lake-2", "lake-1"];

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  mockFiles.clear();
  mockDiskFull = false;
  openApp();
  await events(open("lake"), open("party"));
  await read("lake", listOf("lake", undefined, "older"));
  await read("party");
  await settle();
  mockReads.mockClear();
});

afterEach(() => {
  closeApp();
  jest.useRealTimers();
});

describe("what is saved", () => {
  test("is there after a restart, with stand-in links that make a download ask for real ones", async () => {
    await reopen();
    expect(saved("lake")).toEqual(lake);
    const { pages, pageParams } = savedPhotoList("lake", "user-1")!;
    expect(pageParams).toEqual([undefined]);
    expect(pages[0]).toMatchObject({ nextCursor: "older", signedAt: 0 });
    expect(pages[0]!.items[0]).toEqual({
      ...photosOf("lake")[0],
      url: savedLink("lake-3"),
      thumbnailUrl: savedLink("lake-3/thumbnail"),
      displayUrl: savedLink("lake-3/display"),
    });
  });

  test("holds no link, no name and nothing else the page doesn't need", () => {
    const { text } = mockFiles.get(LAKE)!;
    expect(text).not.toMatch(/https?:|token|signature/i);
    const list = JSON.parse(text);
    expect(Object.keys(list).sort()).toEqual(["closesAt", "confirmedAt", "pages", "userId"]);
    expect(Object.keys(list.pages[0]).sort()).toEqual(["nextCursor", "photos"]);
    const photo = ["addedById", "contentType", "createdAt", "hasCopies", "id"];
    expect(Object.keys(list.pages[0].photos[0]).sort()).toEqual(photo);
  });

  test("a photo that never gets copies still has none", async () => {
    await read("lake", listOf("lake", [buildPhoto({ id: "heic", displayUrl: null, contentType: "image/heic" })]));
    await reopen();
    expect(savedPhotoList("lake", "user-1")?.pages[0]?.items[0]?.displayUrl).toBeNull();
  });

  test("is the newest pages, and one further down writes nothing", async () => {
    // Page by page, as on scrolling.
    const list = new InfiniteQueryObserver(client, {
      queryKey: eventsKeys.gallery("lake"),
      queryFn: ({ pageParam }) => ({
        items: photosOf(`page-${pageParam}`),
        nextCursor: String(pageParam + 1),
        signedAt: Date.now(),
      }),
      initialPageParam: 1,
      getNextPageParam: ({ nextCursor }) => Number(nextCursor),
      enabled: false,
    });
    const close = list.subscribe(() => {});
    await list.refetch();
    for (let page = 2; page <= 6; page += 1) await list.fetchNextPage();
    await settle();
    expect(saved("lake")).toHaveLength(18);

    mockFiles.delete(LAKE);
    await list.fetchNextPage();
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);

    await list.refetch();
    await settle();
    expect(saved("lake")).toHaveLength(18);
    expect(JSON.parse(mockFiles.get(LAKE)!.text).pages.at(-1).nextCursor).toBe("7");
    // With a network only the first shows, so that one request brings it up to date.
    expect(savedPhotoList("lake", "user-1")).toMatchObject({ pages: [{ nextCursor: "2" }], pageParams: [undefined] });
    close();
  });

  test("is not a filtered list, nor one that didn't come", async () => {
    await read("lake", listOf("lake", photosOf("lake", 1)), { addedByIds: ["user-2"] });
    await fail(eventsKeys.gallery("lake"), createConnectionError(new Error("Network request failed")));
    await refuse(eventsKeys.gallery("lake"), 500, "INTERNAL");
    await reopen();
    expect(saved("lake")).toEqual(lake);
  });

  test("stays as it is while part of the list on the page is still the saved one", async () => {
    await reopen();
    const old = savedPhotoList("lake", "user-1")!;
    const next = { items: photosOf("older", 1), nextCursor: null, signedAt: Date.now() };
    await read("lake", { pages: [...old.pages, next], pageParams: [undefined, "older"] });
    await settle();
    expect(saved("lake")).toEqual(lake);
  });

  test.each([["{ half"], ["null"], ['{"userId":"user-1"}']])("starts over when it can't be read (%s)", async (text) => {
    mockFiles.set(LAKE, { text, time: Date.now() });
    expect(saved("lake")).toBeUndefined();
    expect(mockFiles.has(LAKE)).toBe(false);
    await read("lake");
    await reopen();
    expect(saved("lake")).toEqual(lake);
  });

  test("a full disk leaves no list rather than an old one", async () => {
    mockDiskFull = true;
    await read("lake", listOf("lake", photosOf("lake", 1)));
    await settle();
    expect(saved("lake")).toBeUndefined();
  });
});

describe("the saved list goes", () => {
  test.each([
    ["the event closed", () => events(open("lake", { galleryState: "CLOSED" }), open("party"))],
    ["the event was suspended", () => events(open("lake", { status: "SUSPENDED" }), open("party"))],
    ["they were removed: Home doesn't list the event any more", () => events(open("party"))],
    [
      "they left: the app takes the event off Home itself",
      async () => void client.setQueryData(eventsKeys.list("user-1"), [open("party")]),
    ],
    ["the API refuses the event", () => refuse(eventsKeys.detail("lake"), 403, "FORBIDDEN")],
    ["the event was deleted", () => refuse(eventsKeys.detail("lake"), 404, "NOT_FOUND")],
    ["the API refuses its photos", () => refuse(eventsKeys.gallery("lake"), 403, "FORBIDDEN")],
    ["its last photo was deleted or hidden", () => read("lake", listOf("lake", []))],
  ])("when %s, and the other event's stays", async (_, happens) => {
    await happens();
    await reopen();
    expect(mockFiles.has(LAKE)).toBe(false);
    expect(saved("lake")).toBeUndefined();
    expect(saved("party")).toHaveLength(3);
  });

  test("the same when that comes in the second before a new list is saved", async () => {
    await read("lake");
    await refuse(eventsKeys.detail("lake"), 403, "FORBIDDEN");
    await reopen();
    expect(saved("lake")).toBeUndefined();
  });

  test("the same when they leave with its page still open", async () => {
    const page = new QueryObserver(client, { queryKey: eventsKeys.gallery("lake"), staleTime: Infinity });
    const closePage = page.subscribe(() => {});
    await read("lake");
    client.setQueryData(eventsKeys.list("user-1"), [open("party")]);
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);
    closePage();
  });

  test("the same with the event's page open, which still holds the photos in memory", async () => {
    const page = new QueryObserver(client, {
      queryKey: eventsKeys.gallery("lake"),
      queryFn: () => listOf("lake"),
      staleTime: Infinity,
    });
    const closePage = page.subscribe(() => {});
    await read("lake");
    await refuse(eventsKeys.detail("lake"), 403, "FORBIDDEN");
    await settle();
    expect(client.getQueryData(eventsKeys.gallery("lake"))).toBeDefined();
    expect(mockFiles.has(LAKE)).toBe(false);
    closePage();
  });

  test("a photo that was deleted or hidden isn't in the last answer, so not in the list", async () => {
    await read("lake", listOf("lake", photosOf("lake").slice(1)));
    await reopen();
    expect(saved("lake")).toEqual(["lake-2", "lake-1"]);
  });

  test("the account was suspended: every list, also one about to be saved", async () => {
    await read("lake");
    await refuse(eventsKeys.list("user-1"), 403, "ACCOUNT_SUSPENDED");
    await reopen();
    expect([saved("lake"), saved("party")]).toEqual([undefined, undefined]);
  });

  test.each(["signedOut", "sessionExpired", "sessionLeft"] as const)(
    "the account left this phone (%s): every list, and nothing writes one again",
    async (reason) => {
      await read("lake");
      // As the auth context clears an account.
      clearImageCaches();
      accountCleared.runAccountCleared(reason);
      await settle();
      expect([...mockFiles.keys()]).toEqual([]);
    },
  );

  test("a list opens only for the account it was saved for", async () => {
    await reopen();
    expect(saved("lake", "user-2")).toBeUndefined();
    expect(mockFiles.has(LAKE)).toBe(false);
  });
});

describe("a saved list is kept in step with changes", () => {
  test.each([
    "delete /photos/lake-2",
    "post /photos/lake-2/reports",
    "post /events/lake/participants/user-2/reports",
    "delete /events/lake/participants/user-2",
    "delete /events/lake/bans/user-2",
    "post /events/lake/leave",
    "post /events/lake/deactivate",
    "delete /events/lake",
    "post /events/lake/an-action-of-the-future",
  ])("%s drops that event's list, and the next full answer saves it again", async (request) => {
    change(request);
    await reopen();
    expect(saved("lake")).toBeUndefined();
    expect(saved("party")).toHaveLength(3);

    await read("lake", listOf("lake", photosOf("lake").slice(1)));
    await reopen();
    expect(saved("lake")).toEqual(["lake-2", "lake-1"]);
  });

  test.each([
    "put /users/me/blocks/user-2",
    "delete /users/me/blocks/user-2",
    "patch /reports/report-1",
    "delete /users/me",
    "delete /photos/one-this-phone-never-listed",
    "post /an-action-of-the-future",
  ])("%s drops every list", async (request) => {
    change(request);
    await reopen();
    expect([saved("lake"), saved("party")]).toEqual([undefined, undefined]);
  });

  test.each([
    "post /events/lake/photos/upload-urls",
    "post /events/lake/photos/confirm",
    "patch /events/lake",
    "put /events/lake/cover",
    "delete /events/lake/cover",
    "post /events/lake/cover/upload-url",
    "post /events/lake/regenerate-url",
    "post /events/lake/invites/VIEWER/regenerate",
    "put /events/lake/participants/user-2/access",
    "post /events",
    "post /events/join",
    "patch /users/me",
    "put /users/me/avatar",
    "put /users/me/devices",
  ])("%s keeps them", async (request) => {
    change(request);
    await reopen();
    expect(saved("lake")).toEqual(lake);
  });

  test("a list about to be saved isn't, and neither is an answer that was already on its way", async () => {
    await read("lake");
    change("put /users/me/blocks/user-2");
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);

    let answerList = (_list: Gallery) => {};
    const onItsWay = client.fetchQuery({
      queryKey: eventsKeys.gallery("lake"),
      queryFn: () => new Promise<Gallery>((resolve) => (answerList = resolve)),
      staleTime: 0,
    });
    await jest.advanceTimersByTimeAsync(0);
    change("delete /photos/lake-2");
    answerList(listOf("lake"));
    await onItsWay;
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);

    await read("lake", listOf("lake", photosOf("lake").slice(1)));
    await settle();
    expect(saved("lake")).toEqual(["lake-2", "lake-1"]);
  });

  test("no list is saved while a change waits for its answer, and the ones it left alone are after that", async () => {
    const over = apiChanges.runApiChange("delete /photos/lake-2");
    await read("lake");
    await read("party", listOf("party", photosOf("party", 1)));
    await settle();
    mockAppStateChanged("background");
    expect(mockFiles.has(LAKE)).toBe(false);
    expect(saved("party")).toHaveLength(3);

    over();
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);
    expect(saved("party")).toHaveLength(1);
    await read("lake", listOf("lake", photosOf("lake").slice(1)));
    await settle();
    expect(saved("lake")).toEqual(["lake-2", "lake-1"]);
  });

  test("with two changes waiting, none is saved until both are over", async () => {
    const first = apiChanges.runApiChange("delete /photos/lake-2");
    const second = apiChanges.runApiChange("delete /photos/lake-1");
    first();
    await read("lake");
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);
    second();
    await read("lake", listOf("lake", photosOf("lake").slice(0, 1)));
    await settle();
    expect(saved("lake")).toEqual(["lake-3"]);
  });

  test("adding photos holds nothing back", async () => {
    apiChanges.runApiChange("post /events/lake/photos/confirm");
    await read("lake", listOf("lake", photosOf("lake", 4)));
    await settle();
    expect(saved("lake")).toHaveLength(4);
  });

  test("a change that ends after the account left this phone saves and deletes nothing", async () => {
    const over = apiChanges.runApiChange("put /users/me/blocks/user-2");
    await read("lake");
    clearImageCaches();
    accountCleared.runAccountCleared("signedOut");
    mockFiles.set(LAKE, { text: "the next account's", time: Date.now() });
    over();
    await settle();
    expect([...mockFiles.values()].map(({ text }) => text)).toEqual(["the next account's"]);
  });

  test("one more page doesn't make a list right again", async () => {
    const list = new InfiniteQueryObserver(client, {
      queryKey: eventsKeys.gallery("lake"),
      queryFn: ({ pageParam }) => ({ items: photosOf(`page-${pageParam}`), nextCursor: "2", signedAt: Date.now() }),
      initialPageParam: 1,
      getNextPageParam: ({ nextCursor }) => Number(nextCursor),
      enabled: false,
    });
    const close = list.subscribe(() => {});
    await list.refetch();
    change("delete /events/lake/participants/user-2");
    await list.fetchNextPage();
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);

    await list.refetch();
    await settle();
    expect(saved("lake")).toHaveLength(6);
    close();
  });

  test("another role in the event drops its list", async () => {
    await answer(eventsKeys.detail("lake"), open("lake", { accessLevel: "PARTICIPANT" }));
    await reopen();
    expect(saved("lake")).toBeUndefined();
    expect(saved("party")).toHaveLength(3);
  });

  test("what waits to be saved is saved when the app goes to the background", async () => {
    await read("lake", listOf("lake", photosOf("lake").slice(1)));
    mockAppStateChanged("background");
    // Closed at once.
    closeApp();
    openApp();
    expect(saved("lake")).toEqual(["lake-2", "lake-1"]);
  });
});

describe("the closing time", () => {
  test("counts the moment an event opens after a start", async () => {
    await reopen(Date.parse(CLOSES_AT) - NOW - HOUR);
    await events(open("lake"), open("party"));
    await read("lake");
    await reopen(HOUR + 1000);
    expect(saved("lake")).toBeUndefined();
    expect(mockFiles.has(LAKE)).toBe(false);
  });

  test("is the one last heard, also on Home, which stands in for the event offline", async () => {
    const sooner = "2026-10-01T18:00:00.000Z";
    await answer(eventsKeys.detail("lake"), open("lake", { galleryClosesAt: sooner }));
    const [onHome, other] = client.getQueryData<EventResponseDto[]>(eventsKeys.list("user-1"))!;
    expect([onHome!.galleryClosesAt, other!.galleryClosesAt]).toEqual([sooner, CLOSES_AT]);
    await reopen();
    expect(saved("lake")).toEqual(lake);
    await reopen(6 * HOUR);
    expect(saved("lake")).toBeUndefined();
    expect(saved("party")).toHaveLength(3);
  });

  test("a new one heard without the photos drops the list, which has the old one", async () => {
    await reopen();
    await events(open("lake", { galleryClosesAt: "2026-10-02T18:00:00.000Z" }), open("party"));
    expect(mockFiles.has(LAKE)).toBe(false);
  });
});

describe("without an answer from the API", () => {
  const second = photosOf("older", 2);
  /** The event opens with a network after a start, and its photos are asked for. */
  const openWith = async (error: Error) => {
    await read("lake", {
      pages: [...listOf("lake", undefined, "older").pages, ...listOf("lake", second).pages],
      pageParams: [undefined, "older"],
    });
    await reopen();
    const text = mockFiles.get(LAKE)!.text;
    const page = new InfiniteQueryObserver(client, {
      queryKey: eventsKeys.gallery("lake"),
      queryFn: () => Promise.reject(error),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
      initialData: () => savedPhotoList("lake", "user-1"),
      initialDataUpdatedAt: 0,
    });
    const close = page.subscribe(() => {});
    expect(page.getCurrentResult().data?.pages).toHaveLength(1);
    await settle();
    const { data, isError, dataUpdatedAt } = page.getCurrentResult();
    close();
    return { ids: data?.pages.flatMap(({ items }) => items.map(({ id }) => id)), isError, dataUpdatedAt, text };
  };

  test("the rest of the saved list comes in once the first request failed, which still counts as failed", async () => {
    const { ids, text, ...state } = await openWith(createConnectionError(new Error("Network request failed")));
    expect(ids).toEqual([...lake, "older-2", "older-1"]);
    expect(state).toEqual({ isError: true, dataUpdatedAt: 0 });
    // Nothing new was heard, so the phone keeps the list it has.
    expect(mockFiles.get(LAKE)!.text).toBe(text);
  });

  test.each([
    ["an error", createApiError("INTERNAL", { status: 500 }), true],
    ["a refusal", createApiError("FORBIDDEN", { status: 403, code: "FORBIDDEN" }), false],
  ])("it doesn't when the API answers with %s", async (_, error, stays) => {
    expect((await openWith(error)).ids).toEqual(lake);
    expect(mockFiles.has(LAKE)).toBe(stays);
  });

  test("a list the API answered with is left as it is", async () => {
    await fail(eventsKeys.gallery("lake"), createConnectionError(new Error("Network request failed")));
    expect(client.getQueryData<Gallery>(eventsKeys.gallery("lake"))?.pages[0]?.signedAt).toBeGreaterThan(0);
  });

  test("it shows for its lifetime and no longer", async () => {
    const { confirmedAt } = JSON.parse(mockFiles.get(LAKE)!.text);
    expect(savedPhotoList("lake", "user-1", { now: confirmedAt + SAVED_LIST_LIFETIME_MS - 1 })).toBeDefined();
    expect(savedPhotoList("lake", "user-1", { now: confirmedAt + SAVED_LIST_LIFETIME_MS })).toBeUndefined();
    expect(mockFiles.has(LAKE)).toBe(false);
  });

  test("an old one leaves the phone although its event isn't opened, at the start and on coming back", async () => {
    await reopen(SAVED_LIST_LIFETIME_MS / 2);
    await read("party");
    await reopen(SAVED_LIST_LIFETIME_MS / 2);
    await settle();
    expect(mockFiles.has(LAKE)).toBe(false);
    expect(saved("party")).toHaveLength(3);

    jest.setSystemTime(Date.now() + SAVED_LIST_LIFETIME_MS / 2);
    mockAppStateChanged("active");
    expect([...mockFiles.keys()].filter((path) => path.includes("photo-lists"))).toEqual([]);
  });

  test("a clock set back to before it was saved ends it, one that corrects itself by a little doesn't", async () => {
    await reopen(-60_000);
    expect(saved("lake")).toEqual(lake);
    await reopen(-HOUR);
    expect(saved("lake")).toBeUndefined();
  });
});

test("ten events of 200 photos cost a launch no reading, and opening one reads only its own", async () => {
  const ids = Array.from({ length: 10 }, (_, index) => `event-${index}`);
  await events(...ids.map((id) => open(id)));
  for (const id of ids) await read(id, listOf(id, photosOf(id, 200)));
  await reopen();
  mockReads.mockClear();

  await settle();
  mockAppStateChanged("active");
  expect(mockReads).not.toHaveBeenCalled();

  expect(saved("event-4")).toHaveLength(200);
  expect(mockReads.mock.calls).toEqual([["event-4.json"]]);
});
