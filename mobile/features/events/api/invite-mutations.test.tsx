import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import type { EventResponseDto } from "../types";
import { buildEvent, deferred } from "../testing/fixtures";
import { eventsKeys } from "./keys";
import { useRegenerateInviteMutation } from "./mutations";

const mockRegenerate = jest.fn();
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerRegenerateInvite: (...args: unknown[]) => mockRegenerate(...args),
}));

const setup = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
};

test("rotates one invite and puts the new links on the cached roll", async () => {
  const { client, wrapper } = setup();
  client.setQueryData(eventsKeys.detail("event-1"), buildEvent());
  const rotated = buildEvent({
    invites: [
      { accessLevel: "PARTICIPANT", invitationUrl: "https://everglow.social/join/weekend" },
      { accessLevel: "VIEWER", invitationUrl: "https://everglow.social/join/fresh" },
    ],
  });
  mockRegenerate.mockResolvedValue({ data: { data: rotated } });
  const invalidate = jest.spyOn(client, "invalidateQueries");

  const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
  await act(() => result.current.mutateAsync("VIEWER"));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));

  expect(mockRegenerate).toHaveBeenCalledWith({
    path: { eventId: "event-1", accessLevel: "VIEWER" },
    throwOnError: true,
  });
  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(rotated);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: eventsKeys.all });
});

test("leaves the cached roll alone when the reset fails", async () => {
  const { client, wrapper } = setup();
  const event = buildEvent();
  client.setQueryData(eventsKeys.detail("event-1"), event);
  mockRegenerate.mockRejectedValue(new Error("Too many requests"));

  const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
  let failure: unknown;
  await act(async () => {
    failure = await result.current.mutateAsync("PARTICIPANT").catch((error: unknown) => error);
  });
  await waitFor(() => expect(result.current.isError).toBe(true));

  expect(failure).toEqual(new Error("Too many requests"));

  expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(event);
});

describe("a reset without an answer", () => {
  const event = buildEvent();
  const others = event.invites.filter((invite) => invite.accessLevel !== "VIEWER");
  const reset = async (client: QueryClient, wrapper: ReturnType<typeof setup>["wrapper"]) => {
    mockRegenerate.mockRejectedValue(toApiError({ request: {} }));
    const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
    await act(() => result.current.mutateAsync("VIEWER").catch(() => {}));
  };

  test("holds that invite back on the event and on Home's copy, and asks for the event", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.detail("event-1"), event, { updatedAt: 1000 });
    client.setQueryData(eventsKeys.list("user-1"), [event]);

    await reset(client, wrapper);

    expect(client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.invites).toEqual(others);
    expect(client.getQueryData<EventResponseDto[]>(eventsKeys.list("user-1"))?.[0]?.invites).toEqual(others);
    expect(client.getQueryState(eventsKeys.detail("event-1"))).toMatchObject({
      isInvalidated: true,
      dataUpdatedAt: 1000,
    });
  });

  test("holds it back on a page opened from Home's copy, before the event's own answer", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.list("user-1"), [event]);

    await reset(client, wrapper);

    expect(client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.invites).toEqual(others);
  });

  test("an answer from before the reset doesn't bring the code back", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.detail("event-1"), event);
    const early = deferred<EventResponseDto>();
    void client.fetchQuery({ queryKey: eventsKeys.detail("event-1"), queryFn: () => early.promise }).catch(() => {});

    await reset(client, wrapper);
    await act(async () => early.resolve(event));

    expect(client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.invites).toEqual(others);
  });

  test("holds it back from the tap on, for an app that is closed before the answer", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.detail("event-1"), event);
    client.setQueryData(eventsKeys.list("user-1"), [event]);
    mockRegenerate.mockReturnValue(new Promise(() => {}));
    const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
    await act(async () => result.current.mutate("VIEWER"));

    expect(mockRegenerate).toHaveBeenCalled();
    expect(client.getQueryData<EventResponseDto>(eventsKeys.detail("event-1"))?.invites).toEqual(others);
    expect(client.getQueryData<EventResponseDto[]>(eventsKeys.list("user-1"))?.[0]?.invites).toEqual(others);
  });

  test("an old code that loaded while it was on its way is held back too", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.list("user-1"), [event]);
    const answer = deferred<never>();
    mockRegenerate.mockReturnValue(answer.promise);
    const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
    await act(async () => result.current.mutate("VIEWER"));
    client.setQueryData(eventsKeys.list("user-1"), [event]);
    await act(async () => answer.reject(toApiError({ request: {} })));

    expect(client.getQueryData<EventResponseDto[]>(eventsKeys.list("user-1"))?.[0]?.invites).toEqual(others);
  });

  test.each([
    ["the API refused", createApiError("slow down", { status: 429 })],
    ["it never left the phone", createConnectionError(new Error("offline"))],
  ])("gives the code back when %s, and loads again what it stopped", async (_, error) => {
    const { client, wrapper } = setup();
    client.setQueryData(eventsKeys.detail("event-1"), event, { updatedAt: 1000 });
    client.setQueryData(eventsKeys.list("user-1"), [event]);
    mockRegenerate.mockRejectedValue(error);
    const { result } = await renderHook(() => useRegenerateInviteMutation("event-1"), { wrapper });
    await act(() => result.current.mutateAsync("VIEWER").catch(() => {}));

    expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(event);
    expect(client.getQueryData(eventsKeys.list("user-1"))).toEqual([event]);
    expect(client.getQueryState(eventsKeys.detail("event-1"))).toMatchObject({
      isInvalidated: true,
      dataUpdatedAt: 1000,
    });
  });
});
