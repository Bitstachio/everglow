import { eventsKeys } from "@/features/events/api/keys";
import { moderationKeys } from "@/features/moderation/api/keys";
import { QueryClient, QueryClientProvider, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type * as Notifications from "expo-notifications";
import type { ReactNode } from "react";
import { setOpenPath } from "../lib/foreground";
import { useOpenEventReload } from "./use-open-event-reload";

const EVENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
let mockArrive: ((notification: Notifications.Notification) => void) | null = null;
jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: (listener: typeof mockArrive) => {
    mockArrive = listener;
    return { remove: () => (mockArrive = null) };
  },
}));

const arrive = (url: string) =>
  act(async () => mockArrive?.({ request: { content: { data: { url } } } } as unknown as Notifications.Notification));

let client: QueryClient;
/** Something a page on screen has loaded, and how often it asked. */
const loaded = async (queryKey: QueryKey) => {
  const ask = jest.fn().mockResolvedValue([]);
  new QueryObserver(client, { queryKey, queryFn: ask, staleTime: Infinity }).subscribe(() => undefined);
  await act(async () => {});
  expect(ask).toHaveBeenCalledTimes(1);
  return ask;
};
const renderReload = () =>
  renderHook(() => useOpenEventReload(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });

beforeEach(() => {
  client = new QueryClient();
});
afterEach(() => {
  client.clear();
  setOpenPath(null);
});

test.each([`/events/${EVENT}`, `/events/${EVENT}/reports`])(
  "a notification about the event open at %s loads all of it again, and nothing else",
  async (path) => {
    setOpenPath(path);
    await renderReload();
    const about = [
      await loaded(eventsKeys.detail(EVENT)),
      await loaded(eventsKeys.participants(EVENT)),
      await loaded(eventsKeys.gallery(EVENT)),
      await loaded(moderationKeys.reports(EVENT, "OPEN")),
    ];
    const rest = [await loaded(eventsKeys.list("me")), await loaded(eventsKeys.detail(OTHER))];

    await arrive(`/events/${EVENT}/reports`);

    for (const ask of about) expect(ask).toHaveBeenCalledTimes(2);
    for (const ask of rest) expect(ask).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ["another event", `/events/${EVENT}`, `/events/${OTHER}`],
  ["no event", `/events/${EVENT}`, "/"],
  ["an event while Home is open", "/events", `/events/${EVENT}`],
])("one about %s loads nothing", async (_, path, url) => {
  setOpenPath(path);
  await renderReload();
  const ask = await loaded(eventsKeys.detail(EVENT));

  await arrive(url);

  expect(ask).toHaveBeenCalledTimes(1);
});

test("stops listening when it goes", async () => {
  const { unmount } = await renderReload();
  await unmount();
  expect(mockArrive).toBeNull();
});
