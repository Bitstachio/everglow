import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { forgetTaps } from "../lib/notification-taps";
import { useNotificationTaps } from "./use-notification-taps";

type Response = {
  actionIdentifier: string;
  notification: { request: { identifier: string; content: { data: Record<string, unknown> } } };
};

const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";
const ROLL = "/events/11111111-1111-4111-8111-111111111111";
const OTHER_ROLL = "/events/22222222-2222-4222-8222-222222222222";

let mockResponse: Response | null = null;
const mockSubscribers = new Set<() => void>();
const mockSetResponse = (response: Response | null) => {
  mockResponse = response;
  mockSubscribers.forEach((notify) => notify());
};
const mockPush = jest.fn();
let mockPathname = "/events";
let mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false };

// The last response as expo-notifications keeps it: set at launch or by a tap while running, cleared on request.
jest.mock("expo-notifications", () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import("react")>("react");
  return {
    DEFAULT_ACTION_IDENTIFIER: "expo.modules.notifications.actions.DEFAULT",
    useLastNotificationResponse: () =>
      useSyncExternalStore(
        (notify: () => void) => {
          mockSubscribers.add(notify);
          return () => mockSubscribers.delete(notify);
        },
        () => mockResponse,
      ),
    clearLastNotificationResponse: () => mockSetResponse(null),
  };
});
jest.mock("expo-router", () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
  usePathname: () => mockPathname,
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => mockAuth }));

const tap = (identifier: string, data: Record<string, unknown>, actionIdentifier = DEFAULT_ACTION): Response => ({
  actionIdentifier,
  notification: { request: { identifier, content: { data } } },
});

beforeEach(() => {
  queryClient = new QueryClient();
  forgetTaps();
  mockPush.mockReset();
  mockPathname = "/events";
  mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false };
});

let queryClient: QueryClient;
const renderTaps = () =>
  renderHook(() => useNotificationTaps(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

test("a tap that woke the app opens its roll once Home is up, and is cleared", async () => {
  mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }));

  await renderTaps();

  expect(mockPush).toHaveBeenCalledWith(ROLL);
  expect(mockResponse).toBeNull();
});

test("a tap while the app is running opens its roll", async () => {
  await renderTaps();

  await act(async () => mockSetResponse(tap("system-1", { url: `${ROLL}/reports`, notificationId: "n1" })));

  expect(mockPush).toHaveBeenCalledWith(`${ROLL}/reports`);
});

test("a tap about new photos opens the event page, by its link alone", async () => {
  await renderTaps();

  await act(async () => mockSetResponse(tap("system-1", { url: ROLL, type: "PHOTOS_ADDED", notificationId: "n1" })));

  expect(mockPush).toHaveBeenCalledWith(ROLL);
});

test("a tap about the screen already open loads what's new into it", async () => {
  const photos = jest.fn().mockResolvedValue([]);
  const stop = new QueryObserver(queryClient, {
    queryKey: ["photos"],
    queryFn: photos,
    staleTime: Infinity,
  }).subscribe(() => undefined);
  mockPathname = ROLL;
  await renderTaps();
  expect(photos).toHaveBeenCalledTimes(1);

  await act(async () => mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" })));

  expect(photos).toHaveBeenCalledTimes(2);
  expect(mockPush).not.toHaveBeenCalled();
  stop();
});

test("a tap about another event opens it on top of the one that is open", async () => {
  mockPathname = ROLL;
  await renderTaps();

  await act(async () => mockSetResponse(tap("system-1", { url: OTHER_ROLL, notificationId: "n1" })));

  expect(mockPush).toHaveBeenCalledWith(OTHER_ROLL);
});

test("two taps about the event that is open don't open it again", async () => {
  mockPathname = ROLL;
  await renderTaps();

  await act(async () => mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" })));
  await act(async () => mockSetResponse(tap("system-2", { url: ROLL, notificationId: "n2" })));

  expect(mockPush).not.toHaveBeenCalled();
});

test("the same notification opens once, whichever way it reached the app", async () => {
  mockSetResponse(tap("launch-id", { url: ROLL, notificationId: "n1" }));
  await renderTaps();

  await act(async () => mockSetResponse(tap("listener-id", { url: ROLL, notificationId: "n1" })));

  expect(mockPush).toHaveBeenCalledTimes(1);
});

test("waits for the account, then opens", async () => {
  mockAuth = { isAuthenticated: false, isOnboarded: false, isSuspended: false };
  mockPathname = "/";
  mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }));
  const { rerender } = await renderTaps();
  expect(mockPush).not.toHaveBeenCalled();

  mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false };
  await rerender({});
  expect(mockPush).not.toHaveBeenCalled();

  mockPathname = "/events";
  await rerender({});
  expect(mockPush).toHaveBeenCalledWith(ROLL);
});

test.each(["/", "/login", "/onboarding", "/onboarding/username", "/account-suspended"])(
  "doesn't open over %s",
  async (pathname) => {
    mockPathname = pathname;
    mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }));

    await renderTaps();

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockResponse).not.toBeNull();
  },
);

test.each([
  ["before onboarding", { isAuthenticated: true, isOnboarded: false, isSuspended: false }],
  ["while suspended", { isAuthenticated: true, isOnboarded: true, isSuspended: true }],
])("doesn't open %s", async (_label, auth) => {
  mockAuth = auth;
  mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }));

  await renderTaps();

  expect(mockPush).not.toHaveBeenCalled();
});

test("a tap the previous account left unopened never opens for the next one", async () => {
  mockAuth = { isAuthenticated: false, isOnboarded: false, isSuspended: false };
  mockPathname = "/login";
  mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }));
  const { rerender } = await renderTaps();

  // The auth context clears the account (lib/account-cleared.ts).
  await act(async () => forgetTaps());
  mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false };
  mockPathname = "/events";
  await rerender({});

  expect(mockPush).not.toHaveBeenCalled();
});

test("a tap on a path it may not open is dropped", async () => {
  mockSetResponse(tap("system-1", { url: "/delete-account", notificationId: "n1" }));

  await renderTaps();

  expect(mockPush).not.toHaveBeenCalled();
  expect(mockResponse).toBeNull();
});

test("an action button opens nothing", async () => {
  mockSetResponse(tap("system-1", { url: ROLL, notificationId: "n1" }, "dismiss"));

  await renderTaps();

  expect(mockPush).not.toHaveBeenCalled();
});

test("without a notificationId, the system's id tells taps apart", async () => {
  await renderTaps();

  await act(async () => mockSetResponse(tap("system-1", { url: ROLL })));
  await act(async () => mockSetResponse(tap("system-1", { url: ROLL })));
  await act(async () => mockSetResponse(tap("system-2", { url: ROLL })));

  expect(mockPush).toHaveBeenCalledTimes(2);
});
