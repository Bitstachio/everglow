import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { Button, Text, View } from "react-native";
import { profileKeys } from "@/features/profile/api/keys";
import { eventsKeys } from "./keys";
import { useEventsQuery } from "./queries";
import { buildEvent, deferred } from "../testing/fixtures";
import { useCreateEventMutation, useJoinEventMutation, useRefreshEventAfterUpload } from "./mutations";

const mockCreate = jest.fn();
const mockFindAll = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindAll: (...args: unknown[]) => mockFindAll(...args),
  eventsControllerCreate: (...args: unknown[]) => mockCreate(...args),
  eventsControllerJoin: async () => ({ data: { data: { id: "event-1" } } }),
}));

const body = { title: "Meetup", date: "2030-06-15", timezone: "UTC" };
const MutationProbe = () => {
  const mutation = useCreateEventMutation();
  return (
    <View>
      <Button title="Create" onPress={() => mutation.mutate(body)} />
      {mutation.data && <Text>{mutation.data.title}</Text>}
      {mutation.isError && <Text>Creation failed</Text>}
    </View>
  );
};

test.each([true, false])(
  "creation success=%s unwraps the response and invalidates only on success",
  async (success) => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
    const key = eventsKeys.list("user-1");
    client.setQueryData(key, []);
    client.setQueryData(profileKeys.limits(), { usage: { activeEvents: 0 } });
    mockCreate.mockReset();
    if (success) mockCreate.mockResolvedValue({ data: { data: { id: "event-1", ...body } } });
    else mockCreate.mockRejectedValue(new Error("Network unavailable"));
    const view = await render(
      <QueryClientProvider client={client}>
        <MutationProbe />
      </QueryClientProvider>,
    );
    await userEvent.setup().press(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText(success ? "Meetup" : "Creation failed")).toBeOnTheScreen();
    expect(mockCreate).toHaveBeenCalledWith({ body, throwOnError: true });
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(success));
    // The new roll opens from the cache and counts toward the account's active rolls.
    expect(client.getQueryState(profileKeys.limits())?.isInvalidated).toBe(success);
    expect(client.getQueryData(eventsKeys.detail("event-1"))).toEqual(success ? { id: "event-1", ...body } : undefined);
    await view.unmount();
    client.clear();
  },
);

test("joining opens the event from the answer, also after it was refused for a removal", async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const refusal = { queryKey: eventsKeys.detail("event-1"), retry: false };
  await client.prefetchQuery({ ...refusal, queryFn: () => Promise.reject(new Error("Not on this event")) });
  expect(client.getQueryState(refusal.queryKey)?.status).toBe("error");
  const { result } = await renderHook(() => useJoinEventMutation(), {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });

  await act(() => result.current.mutateAsync({ invitationUrl: "https://everglow.social/join/k8Qm2" }));

  // Marked old, so the event also loads again once it is on screen.
  expect(client.getQueryState(refusal.queryKey)).toMatchObject({ status: "success", error: null, isInvalidated: true });
  expect(client.getQueryData(refusal.queryKey)).toEqual({ id: "event-1" });
  client.clear();
});

const ActiveEventsProbe = () => {
  const query = useEventsQuery("user-1");
  const mutation = useCreateEventMutation();
  return (
    <View>
      <Button title="Create" onPress={() => mutation.mutate(body)} disabled={mutation.isPending} />
      {query.isSuccess && <Text>Events loaded</Text>}
      {mutation.isPending && <Text>Creating</Text>}
      {mutation.isSuccess && <Text>Created</Text>}
      {query.data?.map((event) => (
        <Text key={event.id}>{event.title}</Text>
      ))}
    </View>
  );
};

test("creation stays pending until the active event list has refreshed", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  mockFindAll.mockReset().mockResolvedValue({ data: { data: [] } });
  mockCreate.mockReset().mockResolvedValue({ data: { data: buildEvent() } });
  const view = await render(
    <QueryClientProvider client={client}>
      <ActiveEventsProbe />
    </QueryClientProvider>,
  );
  await screen.findByText("Events loaded");
  const pending = deferred<unknown>();
  mockFindAll.mockReturnValue(pending.promise);
  await userEvent.setup().press(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByText("Creating")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  expect(mockFindAll).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Created")).not.toBeOnTheScreen();
  pending.resolve({ data: { data: [buildEvent()] } });
  expect(await screen.findByText("Created")).toBeOnTheScreen();
  expect(screen.getByText(buildEvent().title)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
  await view.unmount();
  client.clear();
});

test("refreshing after an upload invalidates the photos, the event's storage and the roll call's counts", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  client.setQueryData(eventsKeys.photos("event-1"), []);
  client.setQueryData(eventsKeys.detail("event-1"), buildEvent());
  client.setQueryData(eventsKeys.participants("event-1"), []);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  const { result } = await renderHook(() => useRefreshEventAfterUpload(), { wrapper });
  await result.current("event-1");

  expect(client.getQueryState(eventsKeys.photos("event-1"))?.isInvalidated).toBe(true);
  expect(client.getQueryState(eventsKeys.detail("event-1"))?.isInvalidated).toBe(true);
  expect(client.getQueryState(eventsKeys.participants("event-1"))?.isInvalidated).toBe(true);
  client.clear();
});
