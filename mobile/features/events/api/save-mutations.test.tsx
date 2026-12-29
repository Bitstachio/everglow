import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { type ReactNode } from "react";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { eventsKeys } from "./keys";
import {
  useCreateEventMutation,
  useDeactivateEventMutation,
  useDeleteEventMutation,
  useLeaveEventMutation,
  useRegenerateInviteMutation,
  useRemoveEventCoverMutation,
  useSetEventCoverMutation,
  useSetNewEventCoverMutation,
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
  eventsControllerCreate: () => answer(mockSaved),
  eventsControllerRegenerateInvite: () => answer(mockSaved),
  eventsControllerDeactivate: () => answer(mockEnded),
  eventsControllerRemove: () => Promise.resolve({}),
  eventsControllerLeave: () => Promise.resolve({}),
  eventsControllerRemoveCover: () => Promise.resolve({}),
}));
jest.mock("../lib/cover-image", () => ({ prepareCoverImage: () => Promise.resolve({}) }));
jest.mock("@/lib/api/upload-image", () => ({
  ...jest.requireActual("@/lib/api/upload-image"),
  uploadImage: () => Promise.resolve(mockSaved),
}));

const answer = (data: unknown) => Promise.resolve({ data: { data } });
const never = () => new Promise(() => {});

const event = buildEvent({ title: "Old name" });
const mockSaved = event;
const mockEnded = { ...event, deactivatedAt: "2026-10-01T10:00:00.000Z" };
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

test.each<[string, () => { mutateAsync: (input: never) => Promise<unknown> }, unknown]>([
  ["creating an event", useCreateEventMutation, {}],
  ["ending it now", useDeactivateEventMutation, "event-1"],
  ["deleting it", useDeleteEventMutation, "event-1"],
  ["leaving it", useLeaveEventMutation, { eventId: "event-1", photos: "KEEP" }],
  ["changing its cover", () => useSetEventCoverMutation("event-1"), {}],
  ["removing its cover", () => useRemoveEventCoverMutation("event-1"), undefined],
  ["adding a new event's cover", useSetNewEventCoverMutation, { eventId: "event-1", image: {} }],
  ["resetting an invite", () => useRegenerateInviteMutation("event-1"), "VIEWER"],
])("%s is over once the API said yes; Home loads again behind it", async (_what, useSave, input) => {
  const { save } = await renderSave(useSave);

  expect(await save(input as never)).toBe(true);

  expect(mockFindAll).toHaveBeenCalledTimes(1);
});

test.each<[string, () => { mutateAsync: (input: never) => Promise<unknown> }, unknown]>([
  ["deleted", useDeleteEventMutation, "event-1"],
  ["left", useLeaveEventMutation, { eventId: "event-1", photos: "KEEP" }],
])("an event they %s is off Home's list before that loads again", async (_what, useSave, input) => {
  const { save, home } = await renderSave(useSave);

  await save(input as never);

  expect(home()).toEqual(["Other"]);
});

test("an event ended now says so at once, on its page and on Home", async () => {
  const { client, save } = await renderSave(useDeactivateEventMutation);

  await save("event-1");

  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(mockEnded);
  expect(client.getQueryData(eventsKeys.list("user-1"))).toEqual([mockEnded, other]);
});
