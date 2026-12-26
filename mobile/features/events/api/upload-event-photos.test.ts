import { createApiError } from "@/lib/api/errors";
import { deferred } from "../testing/fixtures";
import {
  putEventPhoto,
  uploadEventPhotos,
  type EventPhotoFile,
  type EventPhotoUpdate,
  type PutEventPhoto,
} from "./upload-event-photos";

const mockCreateUploadUrls = jest.fn();
const mockConfirmUploads = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
const mockFileSize = jest.fn();
const mockUploadAsync = jest.fn();
const mockUploadTask = jest.fn();
jest.mock("expo-file-system", () => ({
  File: jest
    .fn()
    .mockImplementation((uri: string) => ({ uri, size: mockFileSize(uri), exists: mockFileSize(uri) >= 0 })),
  UploadTask: jest.fn().mockImplementation((...args: unknown[]) => {
    mockUploadTask(...args);
    return { uploadAsync: () => mockUploadAsync() };
  }),
  UploadType: { BINARY_CONTENT: 0 },
}));
jest.mock("@/lib/api/generated", () => ({
  photosControllerCreateUploadUrls: (...args: unknown[]) => mockCreateUploadUrls(...args),
  photosControllerConfirmUploads: (...args: unknown[]) => mockConfirmUploads(...args),
}));

/** Upload URLs whose PUT storage refuses. */
let refusedUploadUrls = new Set<string>();
const put = jest.fn<ReturnType<PutEventPhoto>, Parameters<PutEventPhoto>>();

const photoFiles = (count: number, sizeBytes = 3): EventPhotoFile[] =>
  Array.from({ length: count }, (_, index) => ({
    uri: `file://photo-${index}.jpg`,
    contentType: "image/jpeg",
    sizeBytes,
  }));

/** One slot per declared file, with ids that carry on across batches. */
let mintedSoFar = 0;
const mintSlots = ({ body }: { body: { files: unknown[] } }) => {
  const slots = body.files.map(() => {
    const photoId = `photo-${mintedSoFar++}`;
    return { photoId, uploadUrl: `https://upload.example.com/${photoId}` };
  });
  return Promise.resolve({ data: { data: slots } });
};

const confirmAllReady = ({ body }: { body: { photoIds: string[] } }) =>
  Promise.resolve({ data: { data: body.photoIds.map((photoId) => ({ photoId, status: "READY" })) } });

beforeEach(() => {
  mintedSoFar = 0;
  refusedUploadUrls = new Set();
  mockCreateUploadUrls.mockReset().mockImplementation(mintSlots);
  mockConfirmUploads.mockReset().mockImplementation(confirmAllReady);
  put.mockReset().mockImplementation(async (file, slot, { onBytes }) => {
    if (refusedUploadUrls.has(slot.uploadUrl)) throw createApiError("Forbidden", { status: 403 });
    onBytes(file.sizeBytes);
  });
});

const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

/** Each file's last update, by index. */
const lastUpdates = (onFile: jest.Mock) => {
  const updates = new Map<number, EventPhotoUpdate>();
  for (const [index, update] of onFile.mock.calls as [number, EventPhotoUpdate][]) updates.set(index, update);
  return [...updates.entries()].sort(([a], [b]) => a - b).map(([, update]) => update);
};

const mintedBatchSizes = () =>
  mockCreateUploadUrls.mock.calls.map(([request]) => (request as { body: { files: unknown[] } }).body.files.length);

/** The ids of every confirm so far, one list a request. */
const confirmed = () =>
  mockConfirmUploads.mock.calls.map(([request]) => (request as { body: { photoIds: string[] } }).body.photoIds);

test("uploads a large selection in batches of 20, one after another, and develops every file", async () => {
  const onFile = jest.fn();

  const result = await uploadEventPhotos("event-1", photoFiles(45), { onFile, put });

  expect(result).toEqual({ total: 45, uploaded: 45, error: null });
  expect(mintedBatchSizes()).toEqual([20, 20, 5]);
  expect(mockCreateUploadUrls).toHaveBeenNthCalledWith(1, {
    path: { eventId: "event-1" },
    body: { files: Array.from({ length: 20 }, () => ({ contentType: "image/jpeg", sizeBytes: 3 })) },
    throwOnError: true,
  });
  // Each photo is confirmed once.
  expect(confirmed().flat().sort()).toEqual(Array.from({ length: 45 }, (_, index) => `photo-${index}`).sort());
  expect(lastUpdates(onFile)).toEqual(
    Array.from({ length: 45 }, (_, index) => ({ kind: "uploaded", photoId: `photo-${index}` })),
  );
  expect(onFile).toHaveBeenCalledWith(0, { kind: "sending", bytesSent: 3 });
});

test("reports each batch's photo ids as soon as they're minted", async () => {
  const onMinted = jest.fn();

  await uploadEventPhotos("event-1", photoFiles(22), { onMinted, put });

  expect(onMinted).toHaveBeenCalledTimes(2);
  expect(onMinted.mock.calls[1][0]).toEqual([
    { index: 20, photoId: "photo-20" },
    { index: 21, photoId: "photo-21" },
  ]);
});

test.each([
  ["EVENT_STORAGE_LIMIT_REACHED", 403, "noRoom"],
  ["EVENT_GALLERY_CLOSED", 403, "closed"],
  // What mint answers someone who is no longer in the event.
  ["FORBIDDEN", 403, "removed"],
  ["REMOVED_FROM_EVENT", 403, "removed"],
  ["NOT_A_MEMBER", 403, "removed"],
  // What mint answers a member who was made a viewer.
  ["VIEWER_CANNOT_UPLOAD", 403, "removed"],
  ["NOT_FOUND", 404, "removed"],
  // A 404 without the API's code came from something in between, not the API.
  [undefined, 404, "refused"],
])("stops at a batch refused with %s (%s) and fails the rest as %s", async (code, status, reason) => {
  const refusal = createApiError("Refused", { status, code });
  mockCreateUploadUrls.mockImplementationOnce(mintSlots).mockRejectedValueOnce(refusal);
  const onFile = jest.fn();

  const result = await uploadEventPhotos("event-1", photoFiles(45), { onFile, put });

  expect(result).toEqual({ total: 45, uploaded: 20, error: refusal });
  const updates = lastUpdates(onFile);
  expect(updates.slice(0, 20).every((update) => update.kind === "uploaded")).toBe(true);
  expect(updates.slice(20)).toEqual(Array.from({ length: 25 }, () => ({ kind: "failed", reason })));
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(2);
  expect(confirmed().flat()).toHaveLength(20);
});

test("a photo is in the event once it has landed, while the rest are still sending", async () => {
  const sending = photoFiles(20).map(() => deferred<unknown>());
  put.mockImplementation(async (file) => {
    await sending[Number(/\d+/.exec(file.uri)![0])]!.promise;
  });
  const onFile = jest.fn();

  const run = uploadEventPhotos("event-1", photoFiles(20), { onFile, put });
  await flush();
  sending[2]!.resolve(undefined);
  await flush();

  expect(lastUpdates(onFile)[2]).toEqual({ kind: "uploaded", photoId: "photo-2" });
  expect(confirmed()).toEqual([["photo-2"]]);
  sending.forEach(({ resolve }) => resolve(undefined));
  await expect(run).resolves.toEqual({ total: 20, uploaded: 20, error: null });
});

test("confirms one request at a time: what lands during one goes together in the next", async () => {
  const first = deferred<unknown>();
  mockConfirmUploads.mockImplementationOnce(async (request) => {
    await first.promise;
    return confirmAllReady(request);
  });

  const run = uploadEventPhotos("event-1", photoFiles(6), { put });
  await flush();
  expect(confirmed()).toEqual([["photo-0"]]);
  first.resolve(undefined);
  await run;

  expect(confirmed()).toEqual([["photo-0"], ["photo-1", "photo-2", "photo-3", "photo-4", "photo-5"]]);
});

test("a confirm with no answer fails only its own photos when a later one works", async () => {
  const lost = new TypeError("Network request failed");
  mockConfirmUploads.mockRejectedValueOnce(lost).mockRejectedValueOnce(lost);
  const onFile = jest.fn();

  const result = await uploadEventPhotos("event-1", photoFiles(21), { onFile, put });

  expect(result).toEqual({ total: 21, uploaded: 20, error: null });
  expect(lastUpdates(onFile)[0]).toEqual({ kind: "failed", reason: "connection" });
});

test("retries a batch once after a storage reservation conflict", async () => {
  const conflict = createApiError("Conflict", { status: 409, code: "STORAGE_RESERVATION_CONFLICT" });
  mockCreateUploadUrls.mockRejectedValueOnce(conflict);

  await expect(uploadEventPhotos("event-1", photoFiles(2), { put })).resolves.toEqual({
    total: 2,
    uploaded: 2,
    error: null,
  });
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(2);
});

/** The request keys of each mint so far, in the order of its files. */
const mintedKeys = () =>
  mockCreateUploadUrls.mock.calls.map(([request]) =>
    (request as { body: { files: { requestKey?: string }[] } }).body.files.map((file) => file.requestKey),
  );

test("names each file by its key, again when the batch is retried", async () => {
  const conflict = createApiError("Conflict", { status: 409, code: "STORAGE_RESERVATION_CONFLICT" });
  mockCreateUploadUrls.mockRejectedValueOnce(conflict);
  const files = photoFiles(2).map((file, index) => ({ ...file, requestKey: `key-${index}` }));

  await uploadEventPhotos("event-1", files, { put });

  expect(mintedKeys()).toEqual([
    ["key-0", "key-1"],
    ["key-0", "key-1"],
  ]);
});

test("drops only the keys of files reserved before when one names a photo already on the roll", async () => {
  const used = createApiError("Key used", { status: 409, code: "UPLOAD_REQUEST_KEY_USED" });
  mockCreateUploadUrls.mockRejectedValueOnce(used).mockRejectedValueOnce(used);
  const files = photoFiles(3).map((file, index) => ({ ...file, requestKey: `key-${index}` }));
  files[1] = { ...files[1]!, resumePhotoId: "photo-before" };
  // Its reservation is gone, so it is minted again; it goes first.
  mockConfirmUploads.mockResolvedValueOnce({ data: { data: [{ photoId: "photo-before", status: "NOT_FOUND" }] } });

  await uploadEventPhotos("event-1", files, { put });

  expect(mintedKeys()).toEqual([
    ["key-1", "key-0", "key-2"],
    [undefined, "key-0", "key-2"],
    [undefined, undefined, undefined],
  ]);
});

test("asks without keys once when one names a photo that is already on the roll", async () => {
  const used = createApiError("Key used", { status: 409, code: "UPLOAD_REQUEST_KEY_USED" });
  mockCreateUploadUrls.mockRejectedValueOnce(used);
  const files = photoFiles(2).map((file, index) => ({ ...file, requestKey: `key-${index}` }));

  await expect(uploadEventPhotos("event-1", files, { put })).resolves.toEqual({ total: 2, uploaded: 2, error: null });

  expect(mintedKeys()).toEqual([
    ["key-0", "key-1"],
    [undefined, undefined],
  ]);
});

test("stops when the retried batch conflicts again", async () => {
  const conflict = createApiError("Conflict", { status: 409, code: "STORAGE_RESERVATION_CONFLICT" });
  mockCreateUploadUrls.mockRejectedValue(conflict);

  await expect(uploadEventPhotos("event-1", photoFiles(2), { put })).resolves.toEqual({
    total: 2,
    uploaded: 0,
    error: conflict,
  });
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(2);
});

test("waits out a 429 for Retry-After and carries on", async () => {
  const sleep = jest.fn().mockResolvedValue(undefined);
  mockCreateUploadUrls
    .mockRejectedValueOnce(createApiError("Slow down", { status: 429, retryAfterSeconds: 37 }))
    .mockRejectedValueOnce(createApiError("Slow down", { status: 429 }));

  const result = await uploadEventPhotos("event-1", photoFiles(2), { sleep, put });

  expect(result).toEqual({ total: 2, uploaded: 2, error: null });
  expect(sleep.mock.calls).toEqual([[37_000], [5_000]]);
});

test("gives up after waiting out three 429s in a row", async () => {
  const sleep = jest.fn().mockResolvedValue(undefined);
  const rateLimited = createApiError("Slow down", { status: 429, retryAfterSeconds: 1 });
  mockCreateUploadUrls.mockRejectedValue(rateLimited);

  const result = await uploadEventPhotos("event-1", photoFiles(2), { sleep, put });

  expect(result).toEqual({ total: 2, uploaded: 0, error: rateLimited });
  expect(sleep).toHaveBeenCalledTimes(3);
});

test("fails a file refused at its PUT or confirm and carries on with the rest", async () => {
  refusedUploadUrls.add("https://upload.example.com/photo-1");
  mockConfirmUploads.mockImplementation(({ body }: { body: { photoIds: string[] } }) =>
    Promise.resolve({
      data: {
        data: body.photoIds.map((photoId) => ({ photoId, status: photoId === "photo-2" ? "MISSING" : "READY" })),
      },
    }),
  );

  const onFile = jest.fn();
  const result = await uploadEventPhotos("event-1", photoFiles(4), { onFile, put });

  expect(result).toEqual({ total: 4, uploaded: 2, error: null });
  expect(lastUpdates(onFile)).toEqual([
    { kind: "uploaded", photoId: "photo-0" },
    { kind: "failed", reason: "refused" },
    { kind: "failed", reason: "refused" },
    { kind: "uploaded", photoId: "photo-3" },
  ]);
  expect(mockConfirmUploads).toHaveBeenCalledWith({
    path: { eventId: "event-1" },
    body: { photoIds: ["photo-0"] },
    throwOnError: true,
  });
  expect(confirmed().flat()).toEqual(["photo-0", "photo-2", "photo-3"]);
});

test("fails a file whose connection dropped as connection, so it can be retried", async () => {
  put.mockImplementationOnce(async () => {
    throw new TypeError("Network request failed");
  });
  const onFile = jest.fn();

  const result = await uploadEventPhotos("event-1", photoFiles(2), { onFile, put });

  expect(result).toEqual({ total: 2, uploaded: 1, error: null });
  expect(lastUpdates(onFile)[0]).toEqual({ kind: "failed", reason: "connection" });
});

test("cancels the files not yet sent when the signal aborts", async () => {
  const controller = new AbortController();
  put.mockImplementationOnce(async (file, _slot, { onBytes }) => {
    onBytes(file.sizeBytes);
    controller.abort();
  });
  const onFile = jest.fn();

  const result = await uploadEventPhotos("event-1", photoFiles(25), { onFile, put, signal: controller.signal });

  const updates = lastUpdates(onFile);
  expect(updates[0]).toEqual({ kind: "uploaded", photoId: "photo-0" });
  expect(updates.slice(4)).toEqual(Array.from({ length: 21 }, () => ({ kind: "failed", reason: "cancelled" })));
  expect(result.uploaded).toBe(1);
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
});

test("retries a confirm whose response was lost, and counts the batch as failed if it is lost again", async () => {
  mockConfirmUploads.mockRejectedValueOnce(new Error("Network unavailable"));
  await expect(uploadEventPhotos("event-1", photoFiles(2), { put })).resolves.toEqual({
    total: 2,
    uploaded: 2,
    error: null,
  });
  expect(confirmed()).toEqual([["photo-0"], ["photo-0"], ["photo-1"]]);

  mockConfirmUploads.mockReset().mockRejectedValue(new Error("Network unavailable"));
  await expect(uploadEventPhotos("event-1", photoFiles(2), { put })).resolves.toEqual({
    total: 2,
    uploaded: 0,
    error: expect.any(Error),
  });
});

describe("putEventPhoto", () => {
  const slot = { photoId: "photo-0", uploadUrl: "https://upload.example.com/photo-0" } as Parameters<PutEventPhoto>[1];
  const [file] = photoFiles(1, 3) as [EventPhotoFile];

  beforeEach(() => {
    mockFileSize.mockReset().mockReturnValue(3);
    mockUploadAsync.mockReset().mockResolvedValue({ status: 200, body: "", headers: {} });
    mockUploadTask.mockReset();
  });

  test("PUTs the file's bytes with its type and reports bytes sent", async () => {
    const onBytes = jest.fn();
    await putEventPhoto(file, slot, { onBytes });

    const [, url, options] = mockUploadTask.mock.calls[0];
    expect(url).toBe(slot.uploadUrl);
    expect(options).toMatchObject({
      sessionType: "background",
      httpMethod: "PUT",
      headers: { "Content-Type": "image/jpeg", "If-None-Match": "*" },
    });
    options.onProgress({ bytesSent: 2, totalBytes: 3 });
    expect(onBytes).toHaveBeenCalledWith(2);
  });

  test("does not PUT a file whose bytes no longer match the size its URL was signed for", async () => {
    mockFileSize.mockReturnValue(99);
    await expect(putEventPhoto(file, slot, { onBytes: jest.fn() })).rejects.toThrow("changed");
    expect(mockUploadTask).not.toHaveBeenCalled();
  });

  test("keeps an unavailable local photo removable instead of starting a native transfer", async () => {
    mockFileSize.mockReturnValue(-1);
    const onFile = jest.fn();
    await uploadEventPhotos("event-1", [file], { onFile });
    expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "missing" }]);
    expect(mockUploadTask).not.toHaveBeenCalled();
    expect(mockConfirmUploads).not.toHaveBeenCalled();
  });

  test("goes on to confirm when storage says the key already holds the bytes (412)", async () => {
    mockUploadAsync.mockResolvedValue({ status: 412, body: "", headers: {} });

    await expect(putEventPhoto(file, slot, { onBytes: jest.fn() })).resolves.toBeUndefined();
  });

  test("doesn't PUT once its link has run out, and reports it expired so it can get a fresh one", async () => {
    const onFile = jest.fn();

    await expect(
      putEventPhoto(file, { ...slot, expiresAt: new Date(Date.now() - 1000).toISOString() }, { onBytes: jest.fn() }),
    ).rejects.toThrow("expired");
    expect(mockUploadTask).not.toHaveBeenCalled();

    const serverNow = Date.now();
    mockCreateUploadUrls.mockResolvedValueOnce({
      data: { data: [{ ...slot, expiresAt: new Date(serverNow - 1000).toISOString() }] },
      headers: { date: new Date(serverNow).toUTCString() },
    });
    await uploadEventPhotos("event-1", [file], { onFile });
    expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "expired" }]);
    expect(mockUploadTask).not.toHaveBeenCalled();
    expect(mockConfirmUploads).not.toHaveBeenCalled();
  });

  test("reads a link's hour on the phone's clock, so a phone set ahead still sends", async () => {
    // The phone's clock is two hours ahead of the API's: by the API's own
    // stamp the link expired an hour ago here, but it was minted just now.
    const serverNow = Date.now() - 2 * 60 * 60 * 1000;
    mockCreateUploadUrls.mockResolvedValueOnce({
      data: { data: [{ ...slot, expiresAt: new Date(serverNow + 60 * 60 * 1000).toISOString() }] },
      headers: { date: new Date(serverNow).toUTCString() },
    });
    const onFile = jest.fn();

    await uploadEventPhotos("event-1", [file], { onFile });

    expect(mockUploadTask).toHaveBeenCalledTimes(1);
    expect(lastUpdates(onFile)).toEqual([{ kind: "uploaded", photoId: "photo-0" }]);
  });

  test("leaves the expiry to storage when the API's clock isn't known", async () => {
    mockCreateUploadUrls.mockResolvedValueOnce({
      data: { data: [{ ...slot, expiresAt: new Date(Date.now() - 1000).toISOString() }] },
    });
    const onFile = jest.fn();

    await uploadEventPhotos("event-1", [file], { onFile });

    expect(mockUploadTask).toHaveBeenCalledTimes(1);
  });

  test("rejects when storage refuses the bytes, which the upload reports as refused", async () => {
    mockUploadAsync.mockResolvedValue({ status: 403, body: "", headers: {} });
    const onFile = jest.fn();

    const result = await uploadEventPhotos("event-1", [file], { onFile });

    expect(result.uploaded).toBe(0);
    expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "refused" }]);
  });
});

test("cancelling during a rate-limit wait stops retries and reports cancellation", async () => {
  const controller = new AbortController();
  mockCreateUploadUrls.mockRejectedValueOnce(createApiError("Slow down", { status: 429, retryAfterSeconds: 60 }));
  const onFile = jest.fn();
  const sleep = jest.fn(async () => {
    controller.abort();
  });
  await uploadEventPhotos("event-1", photoFiles(2), { sleep, put, onFile, signal: controller.signal });
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
  expect(lastUpdates(onFile)).toEqual([
    { kind: "failed", reason: "cancelled" },
    { kind: "failed", reason: "cancelled" },
  ]);
});

test("ending the owning session never confirms a late completed PUT", async () => {
  const session = new AbortController();
  put.mockImplementationOnce(async () => {
    session.abort();
  });
  await uploadEventPhotos("event-1", photoFiles(1), { put, requestSignal: session.signal });
  expect(mockConfirmUploads).not.toHaveBeenCalled();
});

test("Cancel interrupts the real rate-limit timer without waiting for Retry-After", async () => {
  const controller = new AbortController();
  const started = new Promise<void>((resolve) => {
    mockCreateUploadUrls.mockImplementationOnce(async () => {
      resolve();
      throw createApiError("Slow down", { status: 429, retryAfterSeconds: 60 });
    });
  });
  const run = uploadEventPhotos("event-1", photoFiles(1), { put, signal: controller.signal });
  await started;
  await Promise.resolve();
  controller.abort();
  await expect(run).resolves.toMatchObject({ uploaded: 0 });
  expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
});

test("reconciles an interrupted upload without creating a duplicate reservation", async () => {
  const onFile = jest.fn();
  const files = photoFiles(1).map((file) => ({ ...file, resumePhotoId: "already-ready" }));
  await expect(uploadEventPhotos("event-1", files, { onFile, put })).resolves.toMatchObject({ uploaded: 1 });
  expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(onFile).toHaveBeenCalledWith(0, { kind: "uploaded", photoId: "already-ready" });
});

test("keeps an uncertain confirmation recoverable without minting duplicates", async () => {
  mockConfirmUploads.mockRejectedValue(new TypeError("Offline"));
  const onFile = jest.fn();
  await uploadEventPhotos(
    "event-1",
    photoFiles(1).map((file) => ({ ...file, resumePhotoId: "pending" })),
    { put, onFile },
  );
  expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "connection" }]);
});

test.each(["MISSING", "NOT_FOUND", "MISMATCHED"])(
  "mints again only after an explicit %s confirmation verdict",
  async (status) => {
    mockConfirmUploads.mockResolvedValueOnce({ data: { data: [{ photoId: "previous", status }] } });
    await expect(
      uploadEventPhotos(
        "event-1",
        photoFiles(1).map((file) => ({ ...file, resumePhotoId: "previous" })),
        { put },
      ),
    ).resolves.toMatchObject({ uploaded: 1 });
    expect(mockCreateUploadUrls).toHaveBeenCalledTimes(1);
  },
);

describe("a photo the API refuses for good (PHOTO_REJECTED_MATCHES_REMOVED_IMAGE)", () => {
  const refusal = () => createApiError("Can't be added", { status: 422, code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" });

  test("can't be added, while the rest of its batch develops", async () => {
    // The second and third land while the first is being confirmed, so one request asks about both.
    const first = deferred<unknown>();
    mockConfirmUploads
      .mockImplementationOnce(async (request) => {
        await first.promise;
        return confirmAllReady(request);
      })
      .mockRejectedValueOnce(refusal())
      .mockImplementationOnce(({ body }: { body: { photoIds: string[] } }) =>
        Promise.resolve({
          data: {
            data: body.photoIds.map((photoId) => ({
              photoId,
              status: photoId === "photo-1" ? "NOT_FOUND" : "READY",
            })),
          },
        }),
      );
    const onFile = jest.fn();

    const run = uploadEventPhotos("event-1", photoFiles(3), { onFile, put });
    await flush();
    first.resolve(undefined);

    await expect(run).resolves.toEqual({ total: 3, uploaded: 2, error: null });
    // The refusal left the rest pending; confirming again gave their verdicts.
    expect(confirmed()).toEqual([["photo-0"], ["photo-1", "photo-2"], ["photo-1", "photo-2"]]);
    expect(lastUpdates(onFile)).toEqual([
      { kind: "uploaded", photoId: "photo-0" },
      { kind: "failed", reason: "cantAdd" },
      { kind: "uploaded", photoId: "photo-2" },
    ]);
  });

  test("is never minted and sent again when an interrupted upload is reconciled", async () => {
    mockConfirmUploads
      .mockRejectedValueOnce(refusal())
      .mockResolvedValueOnce({ data: { data: [{ photoId: "previous", status: "NOT_FOUND" }] } });
    const onFile = jest.fn();

    await uploadEventPhotos(
      "event-1",
      photoFiles(1).map((file) => ({ ...file, resumePhotoId: "previous" })),
      { onFile, put },
    );

    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
    expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "cantAdd" }]);
  });

  test("leaves NOT_FOUND after any other failure as refused, which can be retried", async () => {
    mockConfirmUploads
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce({ data: { data: [{ photoId: "photo-0", status: "NOT_FOUND" }] } });
    const onFile = jest.fn();

    await uploadEventPhotos("event-1", photoFiles(1), { onFile, put });

    expect(lastUpdates(onFile)).toEqual([{ kind: "failed", reason: "refused" }]);
  });
});

describe("a photo already on the roll (DUPLICATE)", () => {
  test("is on the roll as the frame kept, while the rest of its batch develops", async () => {
    mockConfirmUploads.mockImplementation(({ body }: { body: { photoIds: string[] } }) =>
      Promise.resolve({
        data: {
          data: body.photoIds.map((photoId) =>
            photoId === "photo-1"
              ? { photoId, status: "DUPLICATE", existingPhotoId: "photo-0" }
              : { photoId, status: "READY" },
          ),
        },
      }),
    );
    const onFile = jest.fn();

    const result = await uploadEventPhotos("event-1", photoFiles(3), { onFile, put });

    // A copy is not a new frame, and not a failure to retry.
    expect(result).toEqual({ total: 3, uploaded: 2, error: null });
    expect(lastUpdates(onFile)).toEqual([
      { kind: "uploaded", photoId: "photo-0" },
      { kind: "inEvent", photoId: "photo-0" },
      { kind: "uploaded", photoId: "photo-2" },
    ]);
    expect(confirmed().flat()).toEqual(["photo-0", "photo-1", "photo-2"]);
  });

  test("is never minted and sent again when an interrupted upload is reconciled", async () => {
    mockConfirmUploads.mockResolvedValueOnce({
      data: { data: [{ photoId: "previous", status: "DUPLICATE", existingPhotoId: "kept" }] },
    });
    const onFile = jest.fn();

    const result = await uploadEventPhotos(
      "event-1",
      photoFiles(1).map((file) => ({ ...file, resumePhotoId: "previous" })),
      { onFile, put },
    );

    expect(result).toEqual({ total: 1, uploaded: 0, error: null });
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
    expect(lastUpdates(onFile)).toEqual([{ kind: "inEvent", photoId: "kept" }]);
  });

  test("is final even when the verdict names no frame: nothing is sent again", async () => {
    mockConfirmUploads
      .mockResolvedValueOnce({ data: { data: [{ photoId: "photo-0", status: "DUPLICATE" }] } })
      .mockResolvedValueOnce({ data: { data: [{ photoId: "previous", status: "DUPLICATE" }] } });
    const onFile = jest.fn();

    await uploadEventPhotos("event-1", photoFiles(1), { onFile, put });
    expect(lastUpdates(onFile)).toEqual([{ kind: "inEvent", photoId: undefined }]);

    onFile.mockClear();
    mockCreateUploadUrls.mockClear();
    await uploadEventPhotos(
      "event-1",
      photoFiles(1).map((file) => ({ ...file, resumePhotoId: "previous" })),
      { onFile, put },
    );
    expect(lastUpdates(onFile)).toEqual([{ kind: "inEvent", photoId: undefined }]);
    expect(mockCreateUploadUrls).not.toHaveBeenCalled();
  });
});
