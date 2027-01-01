import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { runAccountCleared } from "@/lib/account-cleared";
import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { buildEvent, buildParticipant, buildPhoto, deferred } from "../testing/fixtures";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";
import { useDeletePhotosMutation, useDeletingPhotos } from "./photo-deletes";

const mockRemove = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  photosControllerRemove: ({ path }: { path: { photoId: string } }) => mockRemove(path.photoId),
}));
const mockNoteDeleted = jest.fn();
jest.mock("../lib/upload-queue", () => ({
  noteDeleted: (...args: unknown[]) => mockNoteDeleted(...args),
}));

const photos = Array.from({ length: 10 }, (_, index) => buildPhoto({ id: `photo-${index}`, addedById: "user-1" }));
const galleryKey = eventsKeys.gallery("event-1");
let client: QueryClient;

beforeEach(() => {
  mockRemove.mockReset().mockResolvedValue({});
  mockNoteDeleted.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData<Gallery>(galleryKey, {
    pages: [{ items: photos, nextCursor: null, signedAt: 0 }],
    pageParams: [undefined],
  });
  client.setQueryData(eventsKeys.detail("event-1"), buildEvent({ photoCount: 30 }));
  client.setQueryData(eventsKeys.participants("event-1"), [buildParticipant({ userId: "user-1", photoCount: 12 })]);
});

afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

const renderDeletes = async () => {
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = await renderHook(
    () => ({ deleting: useDeletingPhotos("event-1"), mutation: useDeletePhotosMutation("event-1") }),
    { wrapper },
  );
  return result;
};

/** The query cache tells whoever shows it a moment later. */
const told = () => new Promise((resolve) => setTimeout(resolve, 5));

const listed = () => client.getQueryData<Gallery>(galleryKey)!.pages[0]!.items.map((photo) => photo.id);

test("asks for four at a time, and reads the event again once for all of them", async () => {
  const answers = photos.map(() => deferred<unknown>());
  photos.forEach((_, index) => mockRemove.mockReturnValueOnce(answers[index]!.promise));
  const invalidate = jest.spyOn(client, "invalidateQueries");
  const result = await renderDeletes();

  let done: Promise<unknown>;
  await act(async () => {
    done = result.current.mutation.mutateAsync(photos);
    await told();
  });
  expect(result.current.deleting.photos).toEqual(photos);
  expect(mockRemove).toHaveBeenCalledTimes(4);
  await act(async () => answers[2]!.resolve({}));
  expect(mockRemove).toHaveBeenCalledTimes(5);
  await act(async () => {
    answers.forEach((answer) => answer.resolve({}));
    await done;
    await told();
  });
  expect(mockRemove).toHaveBeenCalledTimes(10);
  // The photos, the event, its people and its reports, once each.
  expect(invalidate).toHaveBeenCalledTimes(4);
});

test("takes the photos that went out of the lists and counts, and answers with the refused", async () => {
  mockRemove.mockImplementation(async (photoId: string) => {
    if (photoId === "photo-0") throw createApiError("Refused", { status: 403 });
    // Someone else deleted it first: gone is what was asked for.
    if (photoId === "photo-1") throw createApiError("Not found", { status: 404 });
    return {};
  });
  const result = await renderDeletes();

  let refused: unknown;
  await act(async () => {
    refused = await result.current.mutation.mutateAsync(photos.slice(0, 3));
    await told();
  });
  expect(refused).toEqual({ refused: [photos[0]], unconfirmed: false });
  expect(listed()).toEqual(["photo-0", ...photos.slice(3).map((photo) => photo.id)]);
  expect(client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.photoCount).toBe(28);
  expect(client.getQueryData<EventParticipantResponseDto[]>(eventsKeys.participants("event-1"))?.[0]?.photoCount).toBe(
    10,
  );
  expect(result.current.deleting).toEqual({ photos: [], counted: [] });
});

test("an event read again during a delete isn't counted down for the photos already gone", async () => {
  const answers = [0, 1].map(() => deferred<unknown>());
  answers.forEach((answer) => mockRemove.mockReturnValueOnce(answer.promise));
  const result = await renderDeletes();
  // What the page shows: the event as held, without the photos it still counts.
  const shown = () =>
    client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))!.photoCount -
    result.current.deleting.counted.length;

  let done: Promise<unknown>;
  await act(async () => {
    done = result.current.mutation.mutateAsync(photos.slice(0, 2));
    await told();
  });
  expect(shown()).toBe(28);
  await act(async () => {
    answers[0]!.resolve({});
    await told();
  });
  expect(shown()).toBe(28);
  // Read again now, the server counts the one photo already gone no longer.
  await act(async () => {
    client.setQueryData(eventsKeys.detail("event-1"), buildEvent({ photoCount: 29 }));
    await told();
  });
  expect(shown()).toBe(28);
  expect(result.current.deleting.photos).toEqual(photos.slice(0, 2));
  await act(async () => {
    answers[1]!.resolve({});
    await done;
    await told();
  });
  expect(shown()).toBe(28);
});

test("photos whose delete got no answer come back as unconfirmed", async () => {
  mockRemove.mockRejectedValue(toApiError({ request: {} }));
  const result = await renderDeletes();
  let refused: unknown;
  await act(async () => {
    refused = await result.current.mutation.mutateAsync(photos.slice(0, 2));
    await told();
  });
  expect(refused).toEqual({ refused: photos.slice(0, 2), unconfirmed: true });
});

test("offline, every photo comes back instead of waiting out of sight", async () => {
  onlineManager.setOnline(false);
  mockRemove.mockRejectedValue(createConnectionError(new TypeError("Network request failed")));
  const result = await renderDeletes();
  let refused: unknown;
  await act(async () => {
    refused = await result.current.mutation.mutateAsync(photos.slice(0, 2));
    await told();
  });
  expect(refused).toEqual({ refused: photos.slice(0, 2), unconfirmed: false });
  expect(listed()).toHaveLength(10);
});

test("signing out stops what hasn't been asked yet", async () => {
  const answers = [0, 1, 2, 3].map(() => deferred<unknown>());
  answers.forEach((answer) => mockRemove.mockReturnValueOnce(answer.promise));
  const result = await renderDeletes();
  await act(async () => {
    const done = result.current.mutation.mutateAsync(photos);
    await Promise.resolve();
    runAccountCleared("signedOut");
    answers.forEach((answer) => answer.resolve({}));
    await done;
    await told();
  });
  expect(mockRemove).toHaveBeenCalledTimes(4);
});

test("an upload that is still going on no longer counts a photo that is gone, but does count a refused one", async () => {
  mockRemove.mockResolvedValueOnce({}).mockRejectedValueOnce(createApiError("No", { status: 403 }));
  const result = await renderDeletes();
  await act(async () => {
    await result.current.mutation.mutateAsync(photos.slice(0, 2));
  });
  expect(mockNoteDeleted.mock.calls).toEqual([["event-1", "photo-0"]]);
});
