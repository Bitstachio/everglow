import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { type ReactNode } from "react";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { eventsKeys } from "./keys";
import {
  useRemoveEventParticipantMutation,
  useUpdateEventMutation,
  useUpdateParticipantAccessMutation,
} from "./mutations";
import { useEventParticipantsQuery, useEventQuery, useEventsQuery } from "./queries";

const mockFindAll = jest.fn();
const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockUpdate = jest.fn();
const mockUpdateAccess = jest.fn();
const mockRemoveParticipant = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindAll: () => mockFindAll(),
  eventsControllerFindOne: () => mockFindOne(),
  eventsControllerGetParticipants: () => mockGetParticipants(),
  eventsControllerUpdate: () => mockUpdate(),
  eventsControllerUpdateParticipantAccess: () => mockUpdateAccess(),
  eventsControllerRemoveParticipant: () => mockRemoveParticipant(),
}));

const answer = (data: unknown) => Promise.resolve({ data: { data } });
const never = () => new Promise(() => {});

const event = buildEvent({ title: "Old name" });
const other = buildEvent({ id: "event-2", title: "Other" });
const me = buildParticipant();
const grace = buildParticipant({ userId: "user-2", name: "Grace", accessLevel: "PARTICIPANT" });

const clients: QueryClient[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.clear()));

/** Home, the event and its people are on screen and loaded. From here on no refetch is answered. */
const renderSave = async <T,>(useSave: () => { mutateAsync: (input: T) => Promise<unknown> }) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });
  clients.push(client);
  mockFindAll.mockReset().mockReturnValue(answer([event, other]));
  mockFindOne.mockReset().mockReturnValue(answer(event));
  mockGetParticipants.mockReset().mockReturnValue(answer([me, grace]));
  const view = await renderHook(
    () => {
      useEventsQuery("user-1");
      useEventQuery("event-1");
      useEventParticipantsQuery("event-1");
      return useSave();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await act(async () => {});
  [mockFindAll, mockFindOne, mockGetParticipants].forEach((fetch) => fetch.mockReset().mockImplementation(never));
  /** Whether the save was over, so the sheet could close, without any of those refetches. */
  const save = async (input: T) => {
    let saved = false;
    await act(async () => {
      void view.result.current.mutateAsync(input).then(() => (saved = true));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return saved;
  };
  return {
    client,
    save,
    title: () => client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.title,
    home: () => client.getQueryData<EventResponseDto[]>(eventsKeys.list("user-1"))?.map(({ title }) => title),
    people: () =>
      client
        .getQueryData<EventParticipantResponseDto[]>(eventsKeys.participants("event-1"))
        ?.map(({ userId, accessLevel }) => `${userId} ${accessLevel}`),
  };
};

test("a saved name shows everywhere and closes at once; only Home is asked for again", async () => {
  mockUpdate.mockReturnValue(answer({ ...event, title: "New name" }));
  const { save, title, home } = await renderSave(() => useUpdateEventMutation("event-1"));

  expect(await save({ title: "New name" })).toBe(true);

  expect(title()).toBe("New name");
  expect(home()).toEqual(["New name", "Other"]);
  expect(mockFindAll).toHaveBeenCalledTimes(1);
  expect(mockFindOne).not.toHaveBeenCalled();
  expect(mockGetParticipants).not.toHaveBeenCalled();
});

test("a fetch that began before the save can't bring the old name back", async () => {
  mockUpdate.mockReturnValue(answer({ ...event, title: "New name" }));
  const { client, save, title } = await renderSave(() => useUpdateEventMutation("event-1"));
  const early = deferred<unknown>();
  mockFindOne.mockReturnValue(early.promise);
  void client.refetchQueries({ queryKey: eventsKeys.detail("event-1") });

  await save({ title: "New name" });
  await act(async () => early.resolve({ data: { data: event } }));

  expect(title()).toBe("New name");
});

test("a saved role shows at once; only the people are asked for again", async () => {
  mockUpdateAccess.mockReturnValue(answer({ ...grace, accessLevel: "VIEWER" }));
  const { save, people } = await renderSave(() => useUpdateParticipantAccessMutation("event-1"));

  expect(await save({ targetUserId: "user-2", accessLevel: "VIEWER" })).toBe(true);

  expect(people()).toEqual([`user-1 ${me.accessLevel}`, "user-2 VIEWER"]);
  expect(mockGetParticipants).toHaveBeenCalledTimes(1);
  expect(mockFindAll).not.toHaveBeenCalled();
});

test("someone removed is gone at once", async () => {
  mockRemoveParticipant.mockReturnValue(Promise.resolve({ data: undefined }));
  const { save, people } = await renderSave(() => useRemoveEventParticipantMutation("event-1"));

  expect(await save({ targetUserId: "user-2", photos: "KEEP" })).toBe(true);

  expect(people()).toEqual([`user-1 ${me.accessLevel}`]);
});
