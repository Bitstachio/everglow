import { uploadedAmount, uploadingPhotos, summarizeQueue } from "./upload-queue-view";
import type { EventPhotoFile, EventPhotoUpdate } from "../api/upload-event-photos";
import {
  addToQueue,
  activateUploadQueues,
  reconcileQueuePhotos,
  cancelQueue,
  clearUploadQueues,
  dismissClosed,
  fitsOfflineQueue,
  forgetQueue,
  getQueue,
  isQueueOnline,
  OFFLINE_QUEUE_LIMIT,
  onPhotosArrived,
  onPhotosDropped,
  getQueueSession,
  openQueueSession,
  localFileFor,
  noteDeleted,
  removeFromQueue,
  retryQueue,
  useUnsentPhotoCount,
  type UploadItem,
} from "./upload-queue";
import { releaseUploadFile } from "./upload-queue-storage";
import { act, renderHook } from "@testing-library/react-native";
import { runAccountCleared } from "@/lib/account-cleared";
import { onlineManager } from "@tanstack/react-query";

type Upload = (
  eventId: string,
  files: EventPhotoFile[],
  options: {
    onFile: (index: number, update: EventPhotoUpdate) => void;
    onMinted: (minted: { index: number; photoId: string }[]) => void;
    signal: AbortSignal;
    requestSignal: AbortSignal;
  },
) => Promise<unknown>;

const mockRestore = jest.fn(() => new Map());
const mockPersist = jest.fn();
const mockRemoveStorage = jest.fn();
jest.mock("./upload-queue-storage", () => ({
  restoreUploadQueues: () => mockRestore(),
  persistUploadQueues: (...args: unknown[]) => mockPersist(...args),
  releaseUploadFile: jest.fn(),
  removeUploadStorage: (...args: unknown[]) => mockRemoveStorage(...args),
}));

const mockUpload = jest.fn<ReturnType<Upload>, Parameters<Upload>>();
let mockConnectionListener: ((state: { isConnected: boolean; isInternetReachable?: boolean | null }) => void) | null =
  null;

jest.mock("../api/upload-event-photos", () => ({
  uploadEventPhotos: (...args: Parameters<Upload>) => mockUpload(...args),
}));
// What keeps the screen on right now.
const mockAwake = new Set<string>();
jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async (tag: string) => void mockAwake.add(tag),
  deactivateKeepAwake: async (tag: string) => void mockAwake.delete(tag),
}));
const mockFetchConnection = jest.fn();
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
    mockConnectionListener = listener;
    return () => undefined;
  },
  fetch: () => mockFetchConnection(),
}));

const item = (key: string, status: UploadItem["status"] = { kind: "waiting" }): UploadItem => ({
  key,
  name: key,
  uri: `file://${key}.jpg`,
  contentType: "image/jpeg",
  sizeBytes: 100,
  status,
});

/** An item as the queue holds it: stamped with when it was picked. */
const inQueue = (key: string, status: UploadItem["status"] = { kind: "waiting" }) => ({
  ...item(key, status),
  pickedAt: expect.any(Number) as number,
});

/** Every file uploads, as photo-<key>. */
const uploadAll: Upload = async (_eventId, files, { onFile }) => {
  files.forEach((file, index) => onFile(index, { kind: "uploaded", photoId: file.uri }));
};

const settle = jest.fn().mockResolvedValue(undefined);

const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

beforeEach(() => {
  mockAwake.clear();
  clearUploadQueues();
  mockUpload.mockReset().mockImplementation(uploadAll);
  settle.mockReset().mockResolvedValue(undefined);
  mockPersist.mockReset();
  mockRestore.mockReset().mockReturnValue(new Map());
  mockFetchConnection.mockReset().mockResolvedValue({ isConnected: true, isInternetReachable: true });
  // Every test starts online; the connection state is the module's, like the phone's.
  mockConnectionListener?.({ isConnected: true });
});

test.each([
  ["uploaded", { kind: "uploaded" as const, photoId: "p" }],
  ["not uploaded", { kind: "failed" as const, reason: "refused" as const }],
  // Waits a moment before its next try, or for Retry.
  ["dropped", { kind: "failed" as const, reason: "connection" as const }],
])("the screen stays on until the photos are %s", async (_name, outcome) => {
  let finish = () => {};
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    await new Promise<void>((resolve) => (finish = resolve));
    onFile(0, outcome);
  });
  addToQueue("event-1", [item("a")], settle);
  await flush();
  expect(mockAwake.size).toBe(1);
  finish();
  await flush();
  expect(mockAwake.size).toBe(0);
});

test("a photo whose upload waits out a dropped connection lets the screen turn off meanwhile", async () => {
  // As on iOS: the upload neither fails nor ends while the phone is offline.
  mockUpload.mockReturnValueOnce(new Promise(() => {}));
  addToQueue("event-1", [item("a")], settle);
  expect(mockAwake.size).toBe(1);
  onlineManager.setOnline(false);
  expect(getQueue("event-1").running).toBe(true);
  expect(mockAwake.size).toBe(0);
  onlineManager.setOnline(true);
  expect(mockAwake.size).toBe(1);
});

test("photos waiting for a connection let the screen turn off", async () => {
  mockConnectionListener?.({ isConnected: false });
  addToQueue("event-1", [item("a")], settle);
  await flush();
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "waiting" });
  expect(mockAwake.size).toBe(0);
});

test("sends what can go, refreshes the roll, then drops the developed photos", async () => {
  addToQueue("event-1", [item("a"), item("b"), item("big", { kind: "rejected", reason: "tooLarge" })], settle);
  expect(getQueue("event-1").running).toBe(true);
  await flush();

  expect(mockUpload.mock.calls[0][1].map((file) => file.uri)).toEqual(["file://a.jpg", "file://b.jpg"]);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(getQueue("event-1")).toEqual({
    running: false,
    closed: null,
    items: [inQueue("big", { kind: "rejected", reason: "tooLarge" })],
  });
});

test("sends photos added while the roll was refreshing after the last ones", async () => {
  let refreshed: () => void = () => undefined;
  settle.mockImplementationOnce(() => new Promise<void>((resolve) => (refreshed = resolve)));
  addToQueue("event-1", [item("a")], settle);
  await flush();
  expect(settle).toHaveBeenCalledTimes(1);

  // Picked again before the roll's refresh came back.
  addToQueue("event-1", [item("b")], settle);
  refreshed();
  await flush();

  expect(mockUpload.mock.calls.map(([, files]) => files.map((file) => file.uri))).toEqual([
    ["file://a.jpg"],
    ["file://b.jpg"],
  ]);
  expect(getQueue("event-1")).toEqual({ running: false, closed: null, items: [] });
});

test("an open tray keeps completed rows in place after refresh without persisting history", async () => {
  activateUploadQueues("account-a", settle);
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "uploaded", photoId: "p1" });
    onFile(1, { kind: "failed", reason: "refused" });
    onFile(2, { kind: "uploaded", photoId: "p3" });
  });
  const close = openQueueSession("event-1");
  addToQueue("event-1", [item("a"), item("b"), item("c")], settle);
  await flush();

  expect(getQueueSession("event-1").items.map(({ key, status }) => [key, status.kind])).toEqual([
    ["a", "uploaded"],
    ["b", "failed"],
    ["c", "uploaded"],
  ]);
  expect(getQueue("event-1").items.map(({ key }) => key)).toEqual(["b"]);
  expect(
    mockPersist.mock.calls
      .at(-1)![1]
      .get("event-1")
      .items.map(({ key }: UploadItem) => key),
  ).toEqual(["b"]);
  close();
  const closeNext = openQueueSession("event-1");
  addToQueue("event-1", [item("new")], settle);
  await flush();
  expect(getQueueSession("event-1").items.map(({ key }) => key)).toEqual(["new", "b"]);
  closeNext();
});

test("closing the tray while uploading keeps work running and drops success history for the next visit", async () => {
  let finish: () => void = () => undefined;
  mockUpload.mockImplementationOnce(
    (_eventId, _files, { onFile }) =>
      new Promise<void>((resolve) => {
        finish = () => {
          onFile(0, { kind: "uploaded", photoId: "p1" });
          resolve();
        };
      }),
  );
  const close = openQueueSession("event-1");
  addToQueue("event-1", [item("a")], settle);
  close();
  expect(mockUpload.mock.calls[0]![2].signal.aborted).toBe(false);
  expect(getQueue("event-1").items.map(({ key }) => key)).toEqual(["a"]);
  finish();
  await flush();
  const closeNext = openQueueSession("event-1");
  expect(getQueueSession("event-1").items).toEqual([]);
  closeNext();
});

test("server reconciliation marks a recovered row as completed for this visit only", () => {
  const recovered = {
    ...item("restored", { kind: "failed" as const, reason: "interrupted" as const }),
    minted: { photoId: "ready", seq: 1 },
  };
  mockRestore.mockReturnValueOnce(new Map([["event-1", { items: [recovered], running: false, closed: null }]]));
  activateUploadQueues("account-a", settle);
  const close = openQueueSession("event-1");
  reconcileQueuePhotos("event-1", [{ id: "ready" }]);
  expect(getQueueSession("event-1").items[0]?.status).toEqual({ kind: "uploaded", photoId: "ready" });
  expect(getQueue("event-1").items).toEqual([]);
  close();
  expect(getQueueSession("event-1").items).toEqual([]);
  expect(mockUpload).not.toHaveBeenCalled();
});

test("cancelled rows disappear while completed rows remain until the tray closes", async () => {
  const close = openQueueSession("event-1");
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "uploaded", photoId: "p1" });
    onFile(1, { kind: "failed", reason: "cancelled" });
  });
  addToQueue("event-1", [item("a"), item("b")], settle);
  await flush();
  expect(getQueueSession("event-1").items.map(({ key }) => key)).toEqual(["a"]);
  close();
  expect(getQueueSession("event-1").items).toEqual([]);
});

test("counts the photos signing out would drop, across events", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "uploaded", photoId: "p" });
    onFile(1, { kind: "failed", reason: "connection" });
    onFile(2, { kind: "failed", reason: "closed" });
  });
  mockUpload.mockImplementationOnce(() => new Promise(() => undefined));
  const { result } = await renderHook(() => useUnsentPhotoCount());
  expect(result.current).toBe(0);
  await act(async () => {
    addToQueue("event-1", [item("a"), item("b"), item("c")], () => new Promise(() => undefined));
    addToQueue("event-2", [item("d"), item("e")], settle);
    await flush();
  });
  expect(result.current).toBe(3);
  await act(async () => runAccountCleared("signedOut"));
  expect(result.current).toBe(0);
});

test("sign-out clears visible history and an old focus cleanup cannot close a new account's tray", async () => {
  const closeOld = openQueueSession("event-1");
  addToQueue("event-1", [item("old")], settle);
  await flush();
  runAccountCleared("signedOut");
  expect(getQueueSession("event-1").items).toEqual([]);
  const closeNew = openQueueSession("event-1");
  addToQueue("event-1", [item("new")], settle);
  await flush();
  closeOld();
  expect(getQueueSession("event-1").items.map(({ key }) => key)).toEqual(["new"]);
  closeNew();
});

test("keeps a frame that didn't take, and retries it", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "failed", reason: "connection" });
    onFile(1, { kind: "uploaded", photoId: "p" });
  });
  addToQueue("event-1", [item("a"), item("b")], settle);
  await flush();

  expect(getQueue("event-1").items).toEqual([inQueue("a", { kind: "failed", reason: "connection" })]);
  expect(summarizeQueue(getQueue("event-1"))).toMatchObject({ retryable: 1, lostConnection: 1 });

  retryQueue("event-1");
  await flush();
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(getQueue("event-1").items).toEqual([]);
});

test("retrying one failed row preserves the other failures and its original reservation", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onMinted, onFile }) => {
    onMinted([
      { index: 0, photoId: "first" },
      { index: 1, photoId: "second" },
    ]);
    onFile(0, { kind: "failed", reason: "refused" });
    onFile(1, { kind: "failed", reason: "refused" });
  });
  addToQueue("event-1", [item("a"), item("b")], settle);
  await flush();
  retryQueue("event-1", undefined, false, "a");
  await flush();
  expect(mockUpload.mock.calls[1]![1]).toEqual([
    expect.objectContaining({ uri: "file://a.jpg", resumePhotoId: "first" }),
  ]);
  expect(getQueue("event-1").items.map(({ key, status }) => [key, status.kind])).toEqual([["b", "failed"]]);
  removeFromQueue("event-1", "b");
  expect(getQueue("event-1").items).toEqual([]);
  expect(mockUpload).toHaveBeenCalledTimes(2);
});

test("a file whose link ran out goes back in line and gets a fresh one, releasing the old at confirm", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onMinted, onFile }) => {
    onMinted([
      { index: 0, photoId: "first" },
      { index: 1, photoId: "second" },
    ]);
    onFile(0, { kind: "uploaded", photoId: "first" });
    onFile(1, { kind: "failed", reason: "expired" });
  });
  addToQueue("event-1", [item("a"), item("b")], settle);
  await flush();

  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(mockUpload.mock.calls[1]![1]).toEqual([
    expect.objectContaining({ uri: "file://b.jpg", resumePhotoId: "second" }),
  ]);
  expect(getQueue("event-1").items).toEqual([]);
  expect(settle).toHaveBeenCalledTimes(1);
});

test("sends a photo again with its own key after a lost answer, whatever was picked since", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "failed", reason: "connection" });
  });
  addToQueue("event-1", [{ ...item("a"), requestKey: "key-a" }], settle);
  await flush();

  addToQueue("event-1", [{ ...item("b"), requestKey: "key-b" }], settle);
  await flush();
  retryQueue("event-1");
  await flush();

  expect(mockUpload.mock.calls.map(([, files]) => files.map((file) => file.requestKey))).toEqual([
    ["key-a"],
    ["key-b"],
    ["key-a"],
  ]);
  expect(getQueue("event-1").items).toEqual([]);
});

test("removing the last connection failure clears its scheduled retry", async () => {
  jest.useFakeTimers();
  try {
    mockConnectionListener?.({ isConnected: true });
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "failed", reason: "connection" });
    });
    addToQueue("event-1", [item("a")], settle);
    await jest.advanceTimersByTimeAsync(0);
    removeFromQueue("event-1", "a");
    await jest.advanceTimersByTimeAsync(20000);
    expect(getQueue("event-1").items).toEqual([]);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test("retries a frame that lost its connection once the phone is back online", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "failed", reason: "connection" });
  });
  addToQueue("event-1", [item("a")], settle);
  await flush();

  mockConnectionListener?.({ isConnected: false });
  mockConnectionListener?.({ isConnected: true });
  await flush();

  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(getQueue("event-1").items).toEqual([]);
});

test("doesn't retry a roll that closed, and Ok clears it", async () => {
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "uploaded", photoId: "p" });
    onFile(1, { kind: "failed", reason: "closed" });
  });
  addToQueue("event-1", [item("a"), item("b")], settle);
  await flush();

  expect(getQueue("event-1").closed).toEqual({ at: expect.any(String), landed: 1 });
  retryQueue("event-1");
  await flush();
  expect(mockUpload).toHaveBeenCalledTimes(1);

  dismissClosed("event-1");
  expect(getQueue("event-1")).toEqual({ items: [], running: false, closed: null });
});

test("Cancel the rest stops the upload and drops what hadn't gone", async () => {
  let release: () => void = () => undefined;
  mockUpload.mockImplementationOnce(
    (_eventId, _files, { onFile, signal }) =>
      new Promise<void>((resolve) => {
        onFile(0, { kind: "sending", bytesSent: 50 });
        release = () => {
          onFile(0, { kind: "failed", reason: signal.aborted ? "cancelled" : "refused" });
          resolve();
        };
      }),
  );
  addToQueue("event-1", [item("a"), item("b")], settle);
  expect(uploadedAmount(getQueue("event-1").items[0]!)).toBe(0.5);

  cancelQueue("event-1");
  expect(getQueue("event-1").items.map((entry) => entry.key)).toEqual(["a"]);
  release();
  await flush();

  expect(getQueue("event-1").items).toEqual([]);
  expect(mockUpload).toHaveBeenCalledTimes(1);
});

test("leaving the roll stops its tray without refreshing it and forgets what was on it", async () => {
  let release: () => void = () => undefined;
  mockUpload.mockImplementationOnce(
    (_eventId, _files, { onFile, signal }) =>
      new Promise<void>((resolve) => {
        onFile(0, { kind: "sending", bytesSent: 50 });
        release = () => {
          onFile(0, { kind: "failed", reason: signal.aborted ? "cancelled" : "refused" });
          resolve();
        };
      }),
  );
  const settleLeft = jest.fn().mockResolvedValue(undefined);
  activateUploadQueues("user-1", settle);
  addToQueue("event-1", [item("a"), item("b"), item("clip", { kind: "rejected", reason: "video" })], settleLeft);
  addToQueue("event-2", [item("c", { kind: "rejected", reason: "video" })], settle);
  mockPersist.mockClear();

  forgetQueue("event-1");
  release();
  await flush();

  expect(getQueue("event-1")).toEqual({ items: [], running: false, closed: null });
  expect(getQueue("event-2").items.map((entry) => entry.key)).toEqual(["c"]);
  expect(settleLeft).not.toHaveBeenCalled();
  expect(mockUpload).toHaveBeenCalledTimes(1);
  const written = mockPersist.mock.calls.at(-1)?.[1] as Map<string, unknown>;
  expect([...written.keys()]).toEqual(["event-2"]);
});

test("removes a file that can't be added", () => {
  mockUpload.mockImplementation(() => new Promise(() => undefined));
  addToQueue("event-1", [item("a"), item("clip", { kind: "rejected", reason: "video" })], settle);

  removeFromQueue("event-1", "clip");

  expect(getQueue("event-1").items.map((entry) => entry.key)).toEqual(["a"]);
});

test("clearing the account empties every tray", () => {
  mockUpload.mockImplementation(() => new Promise(() => undefined));
  addToQueue("event-1", [item("a")], settle);

  runAccountCleared("signedOut");

  expect(getQueue("event-1").items).toEqual([]);
});

test("a deliberate sign-out removes the account's queue and files from the phone", () => {
  activateUploadQueues("account-a", settle);
  mockUpload.mockImplementation(() => new Promise(() => undefined));
  addToQueue("event-1", [item("a")], settle);
  mockRemoveStorage.mockClear();

  runAccountCleared("signedOut");

  expect(mockRemoveStorage).toHaveBeenCalledWith("account-a");
});

test.each([
  ["an expired session", "sessionExpired"],
  ["a session left behind", "sessionLeft"],
  ["a session left for another account", "switchingAccount"],
] as const)("%s stops the work but keeps the queue for the same account to retry", async (_what, reason) => {
  activateUploadQueues("account-a", settle);
  mockUpload.mockImplementation(() => new Promise(() => undefined));
  addToQueue("event-1", [item("a")], settle);
  const { signal, requestSignal } = mockUpload.mock.calls[0]![2];
  mockRemoveStorage.mockClear();

  runAccountCleared(reason);

  expect(signal.aborted).toBe(true);
  expect(requestSignal.aborted).toBe(true);
  expect(getQueue("event-1").items).toEqual([]);
  expect(mockRemoveStorage).not.toHaveBeenCalled();

  // Signing back in restores what was on disk as interrupted, with Retry.
  const interrupted = { ...item("a", { kind: "failed", reason: "interrupted" }), minted: { photoId: "p1", seq: 1 } };
  mockRestore.mockReturnValueOnce(new Map([["event-1", { items: [interrupted], running: false, closed: null }]]));
  activateUploadQueues("account-a", settle);
  expect(getQueue("event-1").items).toEqual([interrupted]);
  expect(mockRemoveStorage).not.toHaveBeenCalled();
});

test("puts the tray's photos at the top of the sheet, numbered after the roll, until the roll has them", () => {
  const items = [
    item("c", { kind: "uploaded", photoId: "on-roll" }),
    item("b", { kind: "sending", bytesSent: 25 }),
    item("a", { kind: "failed", reason: "connection" }),
    item("v", { kind: "rejected", reason: "video" }),
  ];

  const frames = uploadingPhotos(items, [{ id: "on-roll" }, { id: "older" }], 2);

  expect(
    frames.map(({ item: frame, number, uploadProgress, crossed }) => [frame.key, number, uploadProgress, crossed]),
  ).toEqual([
    ["b", 4, 0.25, false],
    ["a", 3, 0, true],
  ]);
});

test("orders developing frames the way the roll will list them once they land", async () => {
  // The API lists one mint's photos by id, descending, and a later mint first.
  mockUpload.mockImplementationOnce(async (_eventId, _files, { onMinted, onFile }) => {
    onMinted([
      { index: 0, photoId: "b" },
      { index: 1, photoId: "d" },
    ]);
    onMinted([{ index: 2, photoId: "a" }]);
    onFile(0, { kind: "sending", bytesSent: 10 });
    await new Promise(() => undefined);
  });
  addToQueue("event-1", [item("first"), item("second"), item("third"), item("fourth")], settle);
  await flush();

  const order = uploadingPhotos(getQueue("event-1").items, [], 0).map(({ item: frame, number }) => [frame.key, number]);
  expect(order).toEqual([
    ["fourth", 4],
    ["third", 3],
    ["second", 2],
    ["first", 1],
  ]);
});

test("remembers the local file of a developed photo, until the account is cleared", async () => {
  addToQueue("event-1", [item("a")], settle);
  await flush();

  expect(localFileFor("file://a.jpg")).toBe("file://a.jpg");
  runAccountCleared("signedOut");
  expect(localFileFor("file://a.jpg")).toBeUndefined();
});

test("late updates from a cleared account cannot change its replacement tray", async () => {
  let finishOld: () => void = () => undefined;
  mockUpload.mockImplementationOnce(
    (_eventId, _files, { onFile }) =>
      new Promise<void>((resolve) => {
        finishOld = () => {
          onFile(0, { kind: "failed", reason: "closed" });
          resolve();
        };
      }),
  );
  addToQueue("event-1", [item("old")], settle);
  runAccountCleared("signedOut");
  expect(mockUpload.mock.calls[0]![2].requestSignal.aborted).toBe(true);
  const settleNew = jest.fn().mockResolvedValue(undefined);
  mockUpload.mockImplementationOnce(() => new Promise(() => undefined));
  addToQueue("event-1", [item("new")], settleNew);
  finishOld();
  await flush();
  expect(getQueue("event-1")).toEqual({ items: [inQueue("new")], running: true, closed: null });
  expect(settleNew).not.toHaveBeenCalled();
  cancelQueue("event-1");
  expect(mockUpload.mock.calls[1]![2].signal.aborted).toBe(true);
});

test("retains confirmed frames if refreshing the roll fails", async () => {
  settle.mockRejectedValueOnce(new Error("Offline"));
  addToQueue("event-1", [item("a")], settle);
  await flush();
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "uploaded", photoId: "file://a.jpg" });
  expect(getQueue("event-1").running).toBe(false);
});

test("restores interrupted photos for the signed-in account without silently starting them", async () => {
  const interrupted = {
    ...item("restored", { kind: "failed" as const, reason: "interrupted" as const }),
    minted: { photoId: "previous", seq: 1 },
  };
  mockRestore.mockReturnValueOnce(new Map([["event-1", { items: [interrupted], running: false, closed: null }]]));
  activateUploadQueues("account-a", settle);
  expect(getQueue("event-1").items[0]).toEqual(interrupted);
  expect(mockUpload).not.toHaveBeenCalled();
  retryQueue("event-1");
  await flush();
  expect(mockUpload.mock.calls[0]![1][0]).toMatchObject({ resumePhotoId: "previous" });
});

test("a photo already on the server clears a stale recovered failure", () => {
  const recovered = {
    ...item("restored", { kind: "failed" as const, reason: "interrupted" as const }),
    minted: { photoId: "ready", seq: 1 },
  };
  mockRestore.mockReturnValueOnce(new Map([["event-1", { items: [recovered], running: false, closed: null }]]));
  activateUploadQueues("account-a", settle);
  reconcileQueuePhotos("event-1", [{ id: "ready" }]);
  expect(getQueue("event-1").items).toEqual([]);
  expect(mockUpload).not.toHaveBeenCalled();
});

test("bounds automatic connection retries and clears scheduled work on sign-out", async () => {
  jest.useFakeTimers();
  try {
    mockConnectionListener?.({ isConnected: true });
    mockUpload.mockImplementation(async (_eventId, _files, { onFile }) =>
      onFile(0, { kind: "failed", reason: "connection" }),
    );
    addToQueue("event-1", [item("a")], settle);
    await jest.advanceTimersByTimeAsync(20000);
    expect(mockUpload).toHaveBeenCalledTimes(4);
    expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "failed", reason: "connection" });
    runAccountCleared("signedOut");
    await jest.advanceTimersByTimeAsync(60000);
    expect(mockUpload).toHaveBeenCalledTimes(4);
  } finally {
    jest.useRealTimers();
  }
});

test("a photo that lands gives the next dropped one its own retries", async () => {
  jest.useFakeTimers();
  try {
    mockConnectionListener?.({ isConnected: true });
    // Every photo's first try drops, and its second lands.
    const tried = new Set<string>();
    mockUpload.mockImplementation(async (_eventId, files, { onFile }) => {
      const { uri } = files[0]!;
      onFile(0, tried.has(uri) ? { kind: "uploaded", photoId: uri } : { kind: "failed", reason: "connection" });
      tried.add(uri);
    });
    for (const key of ["a", "b", "c", "d"]) {
      addToQueue("event-1", [item(key)], settle);
      await jest.advanceTimersByTimeAsync(1500);
      expect(getQueue("event-1").items).toEqual([]);
    }
    expect(mockUpload).toHaveBeenCalledTimes(8);
  } finally {
    jest.useRealTimers();
  }
});

test("does not send jobs when their durable state cannot be written", async () => {
  activateUploadQueues("account-a", settle);
  mockPersist.mockImplementation(() => {
    throw new Error("Disk full");
  });
  addToQueue("event-1", [item("a")], settle);
  await flush();
  expect(mockUpload).not.toHaveBeenCalled();
  expect(getQueue("event-1").storageError).toBe(true);
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "failed", reason: "refused" });
});

test("native byte progress does not serialize the durable queue for every callback", () => {
  activateUploadQueues("account-a", settle);
  mockUpload.mockImplementationOnce((_eventId, _files, { onFile }) => {
    onFile(0, { kind: "sending", bytesSent: 0 });
    const writes = mockPersist.mock.calls.length;
    for (let bytesSent = 1; bytesSent <= 100; bytesSent += 1) onFile(0, { kind: "sending", bytesSent });
    expect(mockPersist).toHaveBeenCalledTimes(writes);
    return new Promise(() => undefined);
  });
  addToQueue("event-1", [item("a")], settle);
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "sending", bytesSent: 100 });
});

test("native byte progress only reaches the screen when the whole percent changes", () => {
  activateUploadQueues("account-a", settle);
  const big = { ...item("a"), sizeBytes: 1_000_000 };
  let onFile: (index: number, update: EventPhotoUpdate) => void = () => undefined;
  mockUpload.mockImplementationOnce((_eventId, _files, options) => {
    onFile = options.onFile;
    return new Promise(() => undefined);
  });
  addToQueue("event-1", [big], settle);
  onFile(0, { kind: "sending", bytesSent: 0 });
  const before = getQueue("event-1");

  // A thousand callbacks inside the first percent change nothing.
  for (let bytesSent = 1; bytesSent < 10_000; bytesSent += 10) onFile(0, { kind: "sending", bytesSent });
  expect(getQueue("event-1")).toBe(before);

  onFile(0, { kind: "sending", bytesSent: 10_000 });
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "sending", bytesSent: 10_000 });
  onFile(0, { kind: "sending", bytesSent: 1_000_000 });
  expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "sending", bytesSent: 1_000_000 });
});

test("Cancel removes pending connection retries so reconnecting cannot resume cancelled work", async () => {
  let finish: () => void = () => undefined;
  mockUpload.mockImplementationOnce(
    (_eventId, _files, { onFile }) =>
      new Promise<void>((resolve) => {
        onFile(0, { kind: "failed", reason: "connection" });
        onFile(1, { kind: "sending", bytesSent: 1 });
        finish = () => {
          onFile(1, { kind: "failed", reason: "cancelled" });
          resolve();
        };
      }),
  );
  addToQueue("event-1", [item("offline"), item("sending")], settle);
  cancelQueue("event-1");
  finish();
  await flush();
  mockConnectionListener?.({ isConnected: false });
  mockConnectionListener?.({ isConnected: true });
  await flush();
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(getQueue("event-1").items).toEqual([]);
});

describe("offline", () => {
  test("photos picked offline wait in the tray without reserving anything, then go in the order picked once online", async () => {
    mockConnectionListener?.({ isConnected: false });
    expect(isQueueOnline()).toBe(false);

    addToQueue("event-1", [item("a"), item("b")], settle);
    addToQueue("event-1", [item("c")], settle);
    await flush();

    expect(mockUpload).not.toHaveBeenCalled();
    expect(getQueue("event-1")).toMatchObject({ running: false });
    expect(getQueue("event-1").items.map(({ key, status }) => [key, status.kind])).toEqual([
      ["c", "waiting"],
      ["a", "waiting"],
      ["b", "waiting"],
    ]);

    mockConnectionListener?.({ isConnected: true });
    await flush();

    // The queue lists the latest pick first; the earliest pick is sent first, so it lands first.
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockUpload.mock.calls[0][1].map((file) => file.uri)).toEqual([
      "file://a.jpg",
      "file://b.jpg",
      "file://c.jpg",
    ]);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(getQueue("event-1").items).toEqual([]);
  });

  test("a network the phone hasn't vouched for is still tried: only no network at all keeps photos waiting", async () => {
    mockConnectionListener?.({ isConnected: true, isInternetReachable: false });
    expect(isQueueOnline()).toBe(true);

    addToQueue("event-1", [item("a")], settle);
    await flush();

    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  test("photos picked after the connection drops mid-run stay waiting, with nothing reserved for them", async () => {
    let finish: () => void = () => undefined;
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      await new Promise<void>((resolve) => (finish = resolve));
      onFile(0, { kind: "failed", reason: "connection" });
    });
    addToQueue("event-1", [item("a")], settle);
    await flush();
    mockConnectionListener?.({ isConnected: false });
    addToQueue("event-1", [item("late")], settle);

    finish();
    await flush();

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(getQueue("event-1").items.map(({ key, status }) => [key, status.kind])).toEqual([
      ["late", "waiting"],
      ["a", "failed"],
    ]);
  });

  test("back online, what didn't take goes again together with what was waiting", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) =>
      onFile(0, { kind: "failed", reason: "connection" }),
    );
    addToQueue("event-1", [item("dropped")], settle);
    await flush();
    mockConnectionListener?.({ isConnected: false });
    addToQueue("event-1", [item("picked-offline")], settle);
    await flush();
    mockUpload.mockClear();

    mockConnectionListener?.({ isConnected: true });
    await flush();

    expect(mockUpload.mock.calls.flatMap(([, files]) => files.map((file) => file.uri)).sort()).toEqual([
      "file://dropped.jpg",
      "file://picked-offline.jpg",
    ]);
    expect(getQueue("event-1").items).toEqual([]);
  });

  test("Retry while offline puts the files back in the queue instead of failing them again", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) =>
      onFile(0, { kind: "failed", reason: "connection" }),
    );
    addToQueue("event-1", [item("a")], settle);
    await flush();
    mockConnectionListener?.({ isConnected: false });

    retryQueue("event-1");
    await flush();

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "waiting" });
  });

  test("after the app stopped, queued photos go by themselves once the phone is online", async () => {
    const queued = item("queued");
    const dropped = item("dropped", { kind: "failed", reason: "connection" });
    mockRestore.mockReturnValueOnce(
      new Map([
        ["event-1", { items: [queued], running: false, closed: null }],
        ["event-2", { items: [dropped], running: false, closed: null }],
      ]),
    );

    activateUploadQueues("account-a", settle);
    await flush();

    expect(mockUpload.mock.calls.map(([eventId, files]) => [eventId, files.map((file) => file.uri)])).toEqual([
      ["event-1", ["file://queued.jpg"]],
      ["event-2", ["file://dropped.jpg"]],
    ]);
    expect(settle).toHaveBeenCalledWith("event-1");
  });

  test("after the app stopped offline, queued photos keep waiting for the connection", async () => {
    mockFetchConnection.mockResolvedValue({ isConnected: false, isInternetReachable: false });
    mockRestore.mockReturnValueOnce(new Map([["event-1", { items: [item("queued")], running: false, closed: null }]]));

    activateUploadQueues("account-a", settle);
    await flush();

    expect(isQueueOnline()).toBe(false);
    expect(mockUpload).not.toHaveBeenCalled();
    mockConnectionListener?.({ isConnected: true });
    await flush();
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  test("a roll you were taken off while offline drops its tray instead of retrying", async () => {
    activateUploadQueues("account-a", settle);
    mockConnectionListener?.({ isConnected: false });
    addToQueue("event-1", [item("a"), item("b")], settle);
    mockUpload.mockImplementationOnce(async (_eventId, files, { onFile }) =>
      files.forEach((_file, index) => onFile(index, { kind: "failed", reason: "removed" })),
    );

    mockConnectionListener?.({ isConnected: true });
    await flush();

    expect(getQueue("event-1")).toEqual({ items: [], running: false, closed: null });
    expect(mockPersist.mock.calls.at(-1)![1].has("event-1")).toBe(false);
    expect(settle).not.toHaveBeenCalled();
  });

  test("a roll that won't take your photos anymore says once how many didn't make it", async () => {
    const dropped = jest.fn();
    const stop = onPhotosDropped(dropped);
    activateUploadQueues("account-a", settle);
    mockConnectionListener?.({ isConnected: false });
    addToQueue("event-1", [item("a"), item("b"), item("c")], settle);
    addToQueue("event-1", [item("again")], settle);
    // One photo lands and one was already on the roll; then the person is made
    // a viewer, and the rest are refused. Only those two count as not added.
    mockUpload.mockImplementationOnce(async (_eventId, files, { onFile }) => {
      onFile(0, { kind: "uploaded", photoId: "p" });
      onFile(1, { kind: "inEvent", photoId: "kept" });
      files.slice(2).forEach((_file, index) => onFile(index + 2, { kind: "failed", reason: "removed" }));
    });

    mockConnectionListener?.({ isConnected: true });
    await flush();

    expect(dropped).toHaveBeenCalledTimes(1);
    expect(dropped).toHaveBeenCalledWith({ eventId: "event-1", count: 2 });
    expect(getQueue("event-1").items).toEqual([]);

    // Leaving a roll yourself drops its tray too, but there's nothing to tell.
    addToQueue("event-2", [item("d")], settle);
    forgetQueue("event-2");
    expect(dropped).toHaveBeenCalledTimes(1);
    stop();
  });

  test("a roll that closed while offline keeps the closed-roll message and doesn't retry", async () => {
    mockConnectionListener?.({ isConnected: false });
    addToQueue("event-1", [item("a")], settle);
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) =>
      onFile(0, { kind: "failed", reason: "closed" }),
    );

    mockConnectionListener?.({ isConnected: true });
    await flush();
    mockConnectionListener?.({ isConnected: false });
    mockConnectionListener?.({ isConnected: true });
    await flush();

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(getQueue("event-1").closed).not.toBeNull();
    expect(getQueue("event-1").items[0]?.status).toEqual({ kind: "failed", reason: "closed" });
  });

  test("the queue on the phone is capped by files and by bytes", () => {
    mockConnectionListener?.({ isConnected: false });
    const many = (count: number, sizeBytes = 1) =>
      Array.from({ length: count }, (_, index) => ({ ...item(`p${index}`), sizeBytes }));

    expect(fitsOfflineQueue(many(OFFLINE_QUEUE_LIMIT.files))).toBe(true);
    expect(fitsOfflineQueue(many(OFFLINE_QUEUE_LIMIT.files + 1))).toBe(false);
    expect(fitsOfflineQueue(many(2, OFFLINE_QUEUE_LIMIT.bytes / 2 + 1))).toBe(false);

    addToQueue("event-1", many(OFFLINE_QUEUE_LIMIT.files - 1), settle);
    expect(fitsOfflineQueue([item("one-more")])).toBe(true);
    expect(fitsOfflineQueue([item("one-more"), item("two-more")])).toBe(false);
    // Files that can't go hold no copy waiting to send.
    expect(fitsOfflineQueue([item("video", { kind: "rejected", reason: "video" }), item("one-more")])).toBe(true);
  });
});

describe("a photo the roll already has from this person", () => {
  const sameBytes: Upload = async (_eventId, _files, { onFile }) => {
    onFile(0, { kind: "uploaded", photoId: "kept" });
    onFile(1, { kind: "inEvent", photoId: "kept" });
  };

  test("leaves the tray like a developed frame, and its picked copy is released at once", async () => {
    activateUploadQueues("account-a", settle);
    mockUpload.mockImplementationOnce(sameBytes);
    const close = openQueueSession("event-1");
    addToQueue("event-1", [item("first"), item("again")], settle);
    await flush();

    expect(getQueueSession("event-1").items.map(({ key, status }) => [key, status])).toEqual([
      ["first", { kind: "uploaded", photoId: "kept" }],
      ["again", { kind: "inEvent", photoId: "kept" }],
    ]);
    expect(getQueue("event-1").items).toEqual([]);
    expect(jest.mocked(releaseUploadFile)).toHaveBeenCalledWith("account-a", "file://again.jpg");
    expect(localFileFor("kept")).toBe("file://first.jpg");
    close();
  });

  test("leaves the tray even when the roll can't be refreshed, since nothing later would clear it", async () => {
    activateUploadQueues("account-a", settle);
    settle.mockRejectedValueOnce(new Error("offline"));
    mockUpload.mockImplementationOnce(sameBytes);
    addToQueue("event-1", [item("first"), item("again")], settle);
    await flush();

    // The uploaded frame waits for a list that has it; the copy has nothing to wait for.
    expect(getQueue("event-1").items.map(({ key }) => key)).toEqual(["first"]);
  });

  test("is never sent again by Retry", async () => {
    let refreshed: () => void = () => undefined;
    settle.mockImplementationOnce(() => new Promise<void>((resolve) => (refreshed = resolve)));
    mockUpload.mockImplementationOnce(sameBytes);
    addToQueue("event-1", [item("first"), item("again")], settle);
    await flush();

    retryQueue("event-1");
    refreshed();
    await flush();

    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  test("adds no developing frame to the sheet, and counts apart from developed", () => {
    const items = [item("again", { kind: "inEvent", photoId: "kept" }), item("b", { kind: "sending", bytesSent: 25 })];

    expect(uploadingPhotos(items, [{ id: "kept" }], 1).map(({ item: frame }) => frame.key)).toEqual(["b"]);
    expect(summarizeQueue({ items, running: true, closed: null })).toMatchObject({
      uploaded: 0,
      inEvent: 1,
      inFlight: 1,
      retryable: 0,
      rejected: 0,
    });
  });
});

describe("when all the picked photos are in the event", () => {
  const arrived = jest.fn();
  let stop = () => {};
  beforeEach(() => {
    arrived.mockReset();
    stop = onPhotosArrived(arrived);
  });
  afterEach(() => stop());

  /** The first photo arrives, and each of the others ends as given. */
  const firstArrives =
    (...others: EventPhotoUpdate[]): Upload =>
    async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "uploaded", photoId: "p" });
      others.forEach((update, index) => onFile(index + 1, update));
    };

  test("says so once, with how many, before the event is refreshed", async () => {
    let refreshed = () => {};
    settle.mockImplementationOnce(() => new Promise<void>((resolve) => (refreshed = resolve)));
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 2 }]]);
    refreshed();
    await flush();
    expect(arrived).toHaveBeenCalledTimes(1);

    addToQueue("event-1", [item("c")], settle);
    await flush();
    expect(arrived).toHaveBeenLastCalledWith({ eventId: "event-1", count: 1 });
  });

  test("counts photos picked while the others were uploading, and one the event already had", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, files, { onFile }) => {
      addToQueue("event-1", [item("later")], settle);
      files.forEach((_file, index) => onFile(index, { kind: "inEvent", photoId: `kept-${index}` }));
    });
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 3 }]]);
  });

  test.each<[string, EventPhotoUpdate]>([
    ["failed", { kind: "failed", reason: "refused" }],
    ["lost its connection", { kind: "failed", reason: "connection" }],
    ["had no space left", { kind: "failed", reason: "noRoom" }],
    ["was too late", { kind: "failed", reason: "closed" }],
    ["can't be added", { kind: "failed", reason: "cantAdd" }],
  ])("says nothing when one %s", async (_name, update) => {
    mockUpload.mockImplementationOnce(firstArrives(update));
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    expect(getQueue("event-1").items).toHaveLength(1);
    expect(arrived).not.toHaveBeenCalled();
  });

  test("says nothing beside a file that can't be sent, such as a video", async () => {
    addToQueue("event-1", [item("a"), item("video", { kind: "rejected", reason: "video" })], settle);
    await flush();
    expect(arrived).not.toHaveBeenCalled();
  });

  test("says it for all of them once Retry brought the one that failed", async () => {
    mockUpload.mockImplementationOnce(firstArrives({ kind: "failed", reason: "refused" }));
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    retryQueue("event-1");
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 2 }]]);
  });

  test("counts one that seemed to fail but is in the event, even before any other arrived", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile, onMinted }) => {
      onMinted([{ index: 0, photoId: "a" }]);
      onFile(0, { kind: "failed", reason: "refused" });
      reconcileQueuePhotos("event-1", [{ id: "a" }]);
      onFile(1, { kind: "uploaded", photoId: "b" });
    });
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 2 }]]);
  });

  test("doesn't count one that was deleted meanwhile", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "uploaded", photoId: "a" });
      onFile(1, { kind: "uploaded", photoId: "b" });
      noteDeleted("event-1", "a");
      onFile(2, { kind: "uploaded", photoId: "c" });
    });
    addToQueue("event-1", [item("a"), item("b"), item("c")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 2 }]]);
  });

  test("counts a photo that was picked twice once", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "uploaded", photoId: "a" });
      onFile(1, { kind: "inEvent", photoId: "a" });
    });
    addToQueue("event-1", [item("a"), item("a-again")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 1 }]]);
  });

  test("starts from zero after it said so, for photos picked before the event was refreshed", async () => {
    let refreshed = () => {};
    settle.mockImplementationOnce(() => new Promise<void>((resolve) => (refreshed = resolve)));
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    addToQueue("event-1", [item("c")], settle);
    refreshed();
    await flush();
    expect(arrived.mock.calls.map(([{ count }]) => count)).toEqual([2, 1]);
  });

  test("says nothing after Cancel the rest, and doesn't count those photos with the next ones", async () => {
    mockUpload.mockImplementationOnce(async (_eventId, _files, { onFile }) => {
      onFile(0, { kind: "uploaded", photoId: "p" });
      cancelQueue("event-1");
      onFile(1, { kind: "failed", reason: "cancelled" });
    });
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    expect(arrived).not.toHaveBeenCalled();

    addToQueue("event-1", [item("c")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 1 }]]);
  });

  test("starts counting again once the one that failed was removed", async () => {
    mockUpload.mockImplementationOnce(firstArrives({ kind: "failed", reason: "refused" }));
    addToQueue("event-1", [item("a"), item("b")], settle);
    await flush();
    removeFromQueue("event-1", "b");
    addToQueue("event-1", [item("c")], settle);
    await flush();
    expect(arrived.mock.calls).toEqual([[{ eventId: "event-1", count: 1 }]]);
  });
});
