import { isApiError } from "./errors";
import { PUT_TIMEOUT_MS, uploadFile } from "./upload-file";

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const future = () => new Date(Date.now() + 60_000).toISOString();

test("mints for the bytes read from the file, PUTs them typed, and returns the slot", async () => {
  const fileBlob = new Blob(["avatar-bytes"]);
  fetchMock.mockResolvedValueOnce({ blob: async () => fileBlob }).mockResolvedValueOnce({ ok: true });
  const slot = { uploadId: "upload-1", uploadUrl: "https://upload.example.com/avatar", expiresAt: future() };
  const mint = jest.fn().mockResolvedValue(slot);

  await expect(uploadFile({ uri: "file://avatar.jpg", contentType: "image/jpeg", mint })).resolves.toBe(slot);

  expect(mint).toHaveBeenCalledWith({ contentType: "image/jpeg", sizeBytes: fileBlob.size });
  const [url, init] = fetchMock.mock.calls[1];
  expect(url).toBe("https://upload.example.com/avatar");
  expect(init.method).toBe("PUT");
  // Signed into the URL: storage writes the key once and refuses a second PUT (EV-201).
  expect(init.headers).toEqual({ "Content-Type": "image/jpeg", "If-None-Match": "*" });
  expect(init.body.type).toBe("image/jpeg");
  expect(init.body.size).toBe(fileBlob.size);
});

test("does not PUT to a URL that has already expired", async () => {
  fetchMock.mockResolvedValueOnce({ blob: async () => new Blob(["x"]) });
  const mint = jest.fn().mockResolvedValue({
    uploadUrl: "https://upload.example.com/avatar",
    expiresAt: new Date(Date.now() - 1_000).toISOString(),
  });

  await expect(uploadFile({ uri: "file://avatar.jpg", contentType: "image/jpeg", mint })).rejects.toThrow(
    "The photo didn't upload. Try again.",
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("treats 412 as an earlier attempt having landed the bytes, so confirm can go ahead", async () => {
  fetchMock.mockResolvedValueOnce({ blob: async () => new Blob(["x"]) }).mockResolvedValueOnce({
    ok: false,
    status: 412,
  });
  const slot = { uploadUrl: "https://upload.example.com/avatar", expiresAt: future() };
  const mint = jest.fn().mockResolvedValue(slot);

  await expect(uploadFile({ uri: "file://avatar.jpg", contentType: "image/jpeg", mint })).resolves.toBe(slot);
});

test("a refusal by storage reads as a sentence, with the status only for the log and callers", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  fetchMock.mockResolvedValueOnce({ blob: async () => new Blob(["x"]) }).mockResolvedValueOnce({
    ok: false,
    status: 403,
  });
  const mint = jest.fn().mockResolvedValue({ uploadUrl: "https://upload.example.com/avatar", expiresAt: future() });

  const error = await uploadFile({ uri: "file://avatar.jpg", contentType: "image/jpeg", mint }).catch((e) => e);

  expect(isApiError(error)).toBe(true);
  expect(error.message).toBe("Something went wrong. Try again.");
  expect(warn).toHaveBeenCalledWith("image.upload.refused", { status: 403 });
  warn.mockRestore();
  expect(error.status).toBe(403);
});

test("gives up on a PUT that never answers, and leaves no timer behind one that does", async () => {
  jest.useFakeTimers();
  try {
    const mint = jest.fn(async () => ({ uploadUrl: "https://upload.example.com/avatar", expiresAt: future() }));
    const send = () => uploadFile({ uri: "file://avatar.jpg", contentType: "image/jpeg", mint });
    const file = { blob: async () => new Blob(["x"]) };
    fetchMock.mockResolvedValueOnce(file).mockResolvedValueOnce({ ok: true });
    await send();
    expect(jest.getTimerCount()).toBe(0);

    fetchMock
      .mockResolvedValueOnce(file)
      .mockImplementationOnce(
        (_url, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
      );
    const failed = jest.fn();
    void send().catch(failed);
    await jest.advanceTimersByTimeAsync(PUT_TIMEOUT_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(failed).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
