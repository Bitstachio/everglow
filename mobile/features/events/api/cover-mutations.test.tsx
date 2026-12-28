import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { createApiError, createConnectionError, isConnectionError } from "@/lib/api/errors";
import { buildEvent } from "../testing/fixtures";
import { eventsKeys } from "./keys";
import { useCantOpenEvent } from "./queries";
import {
  useEventCoverChange,
  useRemoveEventCoverMutation,
  useSetEventCoverMutation,
  useSetNewEventCoverMutation,
} from "./mutations";

const mockCreateUploadUrl = jest.fn();
const mockConfirm = jest.fn();
const mockRemove = jest.fn();
const mockPrepare = jest.fn();
let mockFileSize = 2048;

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerCreateCoverUploadUrl: (...args: unknown[]) => mockCreateUploadUrl(...args),
  eventsControllerConfirmCoverUpload: (...args: unknown[]) => mockConfirm(...args),
  eventsControllerRemoveCover: (...args: unknown[]) => mockRemove(...args),
}));
jest.mock("../lib/cover-image", () => ({ prepareCoverImage: (...args: unknown[]) => mockPrepare(...args) }));
// The byte handling is covered by upload-file's own tests; here only the mint matters.
jest.mock("@/lib/api/upload-file", () => ({
  uploadFile: async ({ contentType, mint }: { contentType: string; mint: (file: unknown) => Promise<unknown> }) =>
    mint({ contentType, sizeBytes: mockFileSize }),
}));

const image = { uri: "file://cover.jpg", contentType: "image/jpeg" as const };
const framed = {
  photo: { uri: "file://IMG_0001.HEIC", width: 4032, height: 3024 },
  crop: { originX: 0, originY: 378, width: 4032, height: 2268 },
};
const event = buildEvent({ coverUrl: "https://bucket.example.com/event-covers/event-1/old?sig=a" });
const updatedEvent = { ...event, coverUrl: "https://bucket.example.com/event-covers/event-1/new?sig=b" };
const mintResponse = (uploadId: string) => ({
  data: { data: { uploadId, uploadUrl: `https://upload.example.com/${uploadId}`, expiresAt: "2030-01-01T00:00:00Z" } },
});

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  client.setQueryData(eventsKeys.detail("event-1"), event);
  client.setQueryData(eventsKeys.list("user-1"), [event]);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
};

/** Runs the mutation inside act, including React Query's observer notify, which lands on the next tick. */
const settle = (work: () => Promise<unknown>) =>
  act(async () => {
    await work();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockFileSize = 2048;
  mockPrepare.mockResolvedValue(image);
  mockCreateUploadUrl.mockImplementation(async () => mintResponse(`upload-${mockCreateUploadUrl.mock.calls.length}`));
  mockConfirm.mockResolvedValue({ data: { data: updatedEvent } });
  mockRemove.mockResolvedValue({});
});

test("mints for the event, confirms, stores the returned event and refreshes the list", async () => {
  const { client, wrapper } = setup();
  const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });

  await settle(() => expect(result.current.mutateAsync(framed)).resolves.toEqual(updatedEvent));

  expect(mockPrepare).toHaveBeenCalledWith(framed.photo, framed.crop);
  expect(mockCreateUploadUrl).toHaveBeenCalledWith({
    path: { eventId: "event-1" },
    body: { contentType: "image/jpeg", sizeBytes: 2048 },
    throwOnError: true,
  });
  expect(mockConfirm).toHaveBeenCalledWith({
    path: { eventId: "event-1" },
    body: { uploadId: "upload-1" },
    throwOnError: true,
  });
  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(updatedEvent);
  expect(client.getQueryState(eventsKeys.list("user-1"))?.isInvalidated).toBe(true);
});

test.each(["IMAGE_UPLOAD_EXPIRED", "IMAGE_UPLOAD_REJECTED"])(
  "starts over with a new upload URL after %s",
  async (code) => {
    mockConfirm.mockRejectedValueOnce(createApiError("gone", { status: 422, code }));
    const { wrapper } = setup();
    const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });

    await settle(() => result.current.mutateAsync(framed));

    expect(mockCreateUploadUrl).toHaveBeenCalledTimes(2);
    expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ body: { uploadId: "upload-2" } }));
  },
);

test("retries a confirm that lost a race with another organizer once", async () => {
  mockConfirm.mockRejectedValueOnce(createApiError("conflict", { status: 409 }));
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });

  await settle(() => result.current.mutateAsync(framed));

  expect(mockCreateUploadUrl).toHaveBeenCalledTimes(1);
  expect(mockConfirm).toHaveBeenCalledTimes(2);
});

test.each([
  ["a persistent conflict", 409],
  ["a lost organizer role", 403],
])("refetches the event after %s", async (_name, status) => {
  mockConfirm.mockRejectedValue(createApiError("no", { status }));
  const { client, wrapper } = setup();
  const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });

  await settle(() => expect(result.current.mutateAsync(framed)).rejects.toThrow("no"));

  expect(client.getQueryState(eventsKeys.detail("event-1"))?.isInvalidated).toBe(true);
});

describe("without an answer", () => {
  const noAnswer = createConnectionError(new Error("timeout"));
  const isOld = (client: QueryClient) =>
    [eventsKeys.detail("event-1"), eventsKeys.list("user-1")].map((key) => client.getQueryState(key)?.isInvalidated);

  test("a confirm or a removal may have worked: the event and Home's list are loaded again", async () => {
    mockConfirm.mockRejectedValue(noAnswer);
    mockRemove.mockRejectedValue(noAnswer);
    const set = setup();
    const upload = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper: set.wrapper });
    await settle(() => expect(upload.result.current.mutateAsync(framed)).rejects.toBe(noAnswer));
    expect(isOld(set.client)).toEqual([true, true]);

    const removed = setup();
    const removal = await renderHook(() => useRemoveEventCoverMutation("event-1"), { wrapper: removed.wrapper });
    await settle(() => expect(removal.result.current.mutateAsync()).rejects.toBe(noAnswer));
    expect(isOld(removed.client)).toEqual([true, true]);
  });

  test("asking for the upload link changed nothing, so that failure is certain", async () => {
    mockCreateUploadUrl.mockReset().mockRejectedValue(noAnswer);
    const { client, wrapper } = setup();
    const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });
    let caught: unknown;
    await settle(async () => {
      caught = await result.current.mutateAsync(framed).catch((error: unknown) => error);
    });
    expect(isConnectionError(caught)).toBe(false);
    expect((caught as Error).message).toBe("Can’t reach Everglow. Try again in a moment.");
    expect(isOld(client)).toEqual([false, false]);
  });
});

test("rejects a file over 5 MB without asking for an upload URL", async () => {
  mockFileSize = 5 * 1024 * 1024 + 1;
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });

  await settle(() => expect(result.current.mutateAsync(framed)).rejects.toMatchObject({ code: "IMAGE_INVALID_SIZE" }));
  expect(mockCreateUploadUrl).not.toHaveBeenCalled();
});

test("removing clears the cover on the cached event", async () => {
  const { client, wrapper } = setup();
  const { result } = await renderHook(() => useRemoveEventCoverMutation("event-1"), { wrapper });

  await settle(() => result.current.mutateAsync());

  expect(mockRemove).toHaveBeenCalledWith({ path: { eventId: "event-1" }, throwOnError: true });
  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual({ ...event, coverUrl: null });
});

test("uploads a new roll's first frame to the roll named when it starts", async () => {
  const { client, wrapper } = setup();
  client.removeQueries({ queryKey: eventsKeys.detail("event-1") });
  const { result } = await renderHook(() => useSetNewEventCoverMutation(), { wrapper });

  await settle(() => result.current.mutateAsync({ eventId: "event-1", image }));

  expect(mockCreateUploadUrl).toHaveBeenCalledWith(
    expect.objectContaining({ path: { eventId: "event-1" }, body: { contentType: "image/jpeg", sizeBytes: 2048 } }),
  );
  expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-1" } }));
  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(updatedEvent);
  expect(client.getQueryState(eventsKeys.list("user-1"))?.isInvalidated).toBe(true);
});

describe("what is happening to the cover, for a screen opened again meanwhile", () => {
  const tick = () => settle(async () => undefined);
  const changeOf = async (eventId: string, wrapper: ReturnType<typeof setup>["wrapper"]) =>
    (await renderHook(() => useEventCoverChange(eventId), { wrapper })).result;

  test("an upload counts from preparing the photo until it is confirmed", async () => {
    let prepare!: (prepared: typeof image) => void;
    mockPrepare.mockReturnValue(new Promise((resolve) => (prepare = resolve)));
    let confirm!: () => void;
    mockConfirm.mockReturnValue(new Promise((resolve) => (confirm = () => resolve({ data: { data: updatedEvent } }))));
    const { wrapper } = setup();
    const first = await renderHook(() => useSetEventCoverMutation("event-1"), { wrapper });
    await settle(async () => void first.result.current.mutateAsync(framed));
    await first.unmount();

    const change = await changeOf("event-1", wrapper);
    expect(change.current).toBe("uploading");
    expect((await changeOf("event-2", wrapper)).current).toBeNull();
    await settle(async () => prepare(image));
    expect(change.current).toBe("uploading");
    await settle(async () => confirm());
    await tick();
    expect(change.current).toBeNull();
  });

  test("New event's cover counts for its own event until it is confirmed", async () => {
    let confirm!: () => void;
    mockConfirm.mockReturnValue(new Promise((resolve) => (confirm = () => resolve({ data: { data: updatedEvent } }))));
    const { wrapper } = setup();
    const form = await renderHook(() => useSetNewEventCoverMutation(), { wrapper });
    await settle(async () => void form.result.current.mutateAsync({ eventId: "event-1", image }));
    await form.unmount();

    const change = await changeOf("event-1", wrapper);
    expect(change.current).toBe("uploading");
    expect((await changeOf("event-2", wrapper)).current).toBeNull();
    await settle(async () => confirm());
    await tick();
    expect(change.current).toBeNull();
  });

  test("a removal counts until it is done, or fails", async () => {
    let fail!: (reason: Error) => void;
    mockRemove.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { wrapper } = setup();
    const first = await renderHook(() => useRemoveEventCoverMutation("event-1"), { wrapper });
    await settle(async () => void first.result.current.mutateAsync().catch(() => undefined));
    await first.unmount();

    const change = await changeOf("event-1", wrapper);
    expect(change.current).toBe("removing");
    await settle(async () => fail(new Error("Offline")));
    await tick();
    expect(change.current).toBeNull();
  });
});

describe("whether someone can't open an event any more", () => {
  const down = createApiError("down", { status: 500 });

  test("Home's list without it says so, also while it waits to be loaded again", async () => {
    const { client, wrapper } = setup();
    const { result } = await renderHook(() => useCantOpenEvent(), { wrapper });
    expect(result.current("event-1", down)).toBe(false);
    // Leaving forgets the event and loads the list without it.
    client.removeQueries({ queryKey: eventsKeys.detail("event-1") });
    client.setQueryData(eventsKeys.list("user-1"), []);
    expect(result.current("event-1", down)).toBe(true);
    // As right after a cover change that got no answer.
    await client.invalidateQueries({ queryKey: eventsKeys.all });
    expect(result.current("event-1", createConnectionError(new Error("timeout")))).toBe(true);
    client.removeQueries({ queryKey: eventsKeys.list("user-1") });
    expect(result.current("event-1", down)).toBe(false);
  });

  test("a list from before the event was created doesn't", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.list("user-1"), [], { updatedAt: Date.now() - 1000 });
    const { result } = await renderHook(() => useCantOpenEvent(), { wrapper });
    expect(result.current("event-1", down)).toBe(false);
  });

  test.each([
    [403, "FORBIDDEN", true],
    [404, "NOT_FOUND", true],
    [403, "ORGANIZER_ONLY", false],
  ])("the API's %s %s: %s", async (status, code, expected) => {
    const { result } = await renderHook(() => useCantOpenEvent(), { wrapper: setup().wrapper });
    expect(result.current("event-1", createApiError("no", { status, code }))).toBe(expected);
  });
});
