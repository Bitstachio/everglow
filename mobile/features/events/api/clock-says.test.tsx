import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { createConnectionError } from "@/lib/api/errors";
import { OPEN_ANSWER_MS } from "../lib/events";
import { buildEvent, buildPhoto } from "../testing/fixtures";
import type { EventResponseDto } from "../types";
import { eventsKeys } from "./keys";
import { useRemoveEventCoverMutation, useUpdateEventMutation } from "./mutations";
import { useDeletePhotosMutation } from "./photo-deletes";
import { useEventQuery, useListedEvent } from "./queries";

const mockFindOne = jest.fn();
const mockUpdate = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: () => mockFindOne(),
  eventsControllerFindAll: () => new Promise(() => {}),
  eventsControllerUpdate: () => mockUpdate(),
  eventsControllerRemoveCover: () => Promise.resolve({}),
  photosControllerRemove: () => Promise.resolve({}),
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const answers = (event: EventResponseDto) => mockFindOne.mockResolvedValue({ data: { data: event } });
const noAnswer = () => mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
/** Lets time pass a minute at a time, since React only renders after each `act`. */
const pass = async (ms: number) => {
  for (let left = ms; left >= 0; left -= MINUTE) {
    await act(async () => void (await jest.advanceTimersByTimeAsync(Math.min(left, MINUTE))));
    if (left === MINUTE) break;
  }
};

let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
/** A page that shows the event, once it has loaded. */
const openPage = async () => {
  const view = await renderHook(() => useEventQuery("event-1"), { wrapper });
  await pass(0);
  return { ...view, shows: () => view.result.current.data?.galleryState };
};

beforeEach(() => {
  jest.useFakeTimers();
  mockFindOne.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: MINUTE, gcTime: Infinity } } });
});
afterEach(async () => {
  await act(async () => onlineManager.setOnline(true));
  client.clear();
  jest.useRealTimers();
});

test("an event closes with its closing time, asks at once, and stops asking when the API says it has closed", async () => {
  const event = buildEvent({ galleryClosesAt: later(MINUTE / 2) });
  answers(event);
  const page = await openPage();
  answers({ ...event, galleryState: "CLOSED", invites: [] });

  await pass(MINUTE);
  expect(page.shows()).toBe("CLOSED");
  expect(mockFindOne).toHaveBeenCalledTimes(2);

  await pass(3 * HOUR);
  expect(mockFindOne).toHaveBeenCalledTimes(2);
});

test("an open page that somebody comes back to is right at once, also when nothing is asked", async () => {
  answers(buildEvent({ galleryClosesAt: later(MINUTE / 6) }));
  const page = await openPage();
  await act(async () => onlineManager.setOnline(false));
  // Not a minute yet: the answer still counts as fresh, and no timer has run.
  jest.setSystemTime(Date.now() + MINUTE / 2);
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(page.shows()).toBe("CLOSED");
  focusManager.setFocused(undefined);
});

test("a date that was moved: closed while requests fail, then asked every minute until it opens again", async () => {
  const event = buildEvent({ galleryClosesAt: later(MINUTE / 2) });
  answers(event);
  const page = await openPage();
  noAnswer();
  await pass(MINUTE);
  expect(page.shows()).toBe("CLOSED");
  expect(page.result.current.data).toMatchObject({ invites: [], invitationUrl: null });
  await pass(10 * MINUTE);
  expect(page.shows()).toBe("CLOSED");
  expect(mockFindOne.mock.calls.length).toBeLessThanOrEqual(12);

  answers({ ...event, galleryClosesAt: later(48 * HOUR) });
  // The next question, a minute after the last failure.
  await pass(MINUTE + 1000);
  expect(page.shows()).toBe("OPEN");
  const asked = mockFindOne.mock.calls.length;
  await pass(3 * HOUR);
  expect(mockFindOne).toHaveBeenCalledTimes(asked);
});

test("a phone clock that is ahead: the API's word counts, asked once a minute however long and on two pages", async () => {
  const event = buildEvent({ galleryClosesAt: later(-MINUTE) });
  answers(event);
  const page = await openPage();
  const above = await openPage();
  await pass(3 * HOUR);
  expect(page.shows()).toBe("OPEN");
  expect(above.shows()).toBe("OPEN");
  expect(mockFindOne.mock.calls.length).toBeGreaterThan(150);
  expect(mockFindOne.mock.calls.length).toBeLessThanOrEqual(181);

  // Offline from here on: that answer counts for a while, not for good.
  await act(async () => onlineManager.setOnline(false));
  await pass(OPEN_ANSWER_MS + MINUTE);
  expect(page.shows()).toBe("CLOSED");
});

test("closed offline, a page opened later still says so, and so does Home's copy", async () => {
  const event = buildEvent({ galleryClosesAt: later(MINUTE / 2) });
  answers(event);
  client.setQueryData(eventsKeys.list("user-1"), [event]);
  const page = await openPage();
  await act(async () => onlineManager.setOnline(false));
  await pass(MINUTE);
  await page.unmount();

  mockFindOne.mockReturnValue(new Promise(() => {}));
  await act(async () => onlineManager.setOnline(true));
  const again = await openPage();
  expect(again.shows()).toBe("CLOSED");
  const listed = await renderHook(() => useListedEvent("event-1"), { wrapper });
  expect(listed.result.current).toMatchObject({ galleryState: "CLOSED", invites: [] });
});

test("what the app changes itself is no answer: the event stays closed", async () => {
  const event = buildEvent({ galleryClosesAt: later(MINUTE / 2), photoCount: 2 });
  const other = buildEvent({ id: "event-2", galleryClosesAt: later(MINUTE / 2) });
  answers(event);
  const listKey = eventsKeys.list("user-1");
  client.setQueryData(listKey, [event, other]);
  const page = await openPage();
  await act(async () => onlineManager.setOnline(false));
  await pass(MINUTE);
  const listedAt = client.getQueryState(listKey)?.dataUpdatedAt;

  const change = await renderHook(
    () => ({
      photos: useDeletePhotosMutation("event-1"),
      cover: useRemoveEventCoverMutation("event-1"),
      other: useUpdateEventMutation("event-2"),
    }),
    { wrapper },
  );
  mockUpdate.mockResolvedValue({ data: { data: other } });
  await act(async () => {
    void change.result.current.photos.mutateAsync([buildPhoto()]);
    void change.result.current.cover.mutateAsync();
    void change.result.current.other.mutateAsync({ title: "New name" });
  });
  await pass(MINUTE);
  expect(page.shows()).toBe("CLOSED");
  expect(client.getQueryState(listKey)?.dataUpdatedAt).toBe(listedAt);
});
