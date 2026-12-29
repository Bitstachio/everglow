import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Alert, Button, Text, View } from "react-native";
import { makeQueryClient } from "@/lib/query/client";
import { isLastDay } from "../lib/events";
import { buildEvent } from "../testing/fixtures";
import { useEventsScreen } from "./use-events-screen";

const mockFindAll = jest.fn();
const mockNavigate = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindAll: (...args: unknown[]) => mockFindAll(...args),
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1", details: { name: "Ada", avatarUrl: null } } }),
}));
/** What the screen does each time it comes in front. */
const mockOnFocus = new Set<() => void>();
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate }),
  useFocusEffect: (callback: () => (() => void) | undefined) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(() => {
      mockOnFocus.add(callback);
      const stop = callback();
      return () => {
        mockOnFocus.delete(callback);
        stop?.();
      };
    }, [callback]);
  },
}));

const Probe = () => {
  const { groups, now, isLoading, isOffline, isUnreachable, loadFailure, onNewEvent, onOpenEvent, onScan, onRefresh } =
    useEventsScreen();
  const firstLive = groups.live[0];
  return (
    <View>
      <Text>{isLoading ? "Loading" : "Loaded"}</Text>
      <Text testID="offline">{isOffline ? "offline" : isUnreachable ? "unreachable" : "online"}</Text>
      <Text testID="load-failed">{loadFailure ? (loadFailure.offline ? "offline" : "failed") : "ok"}</Text>
      <Text testID="live">{groups.live.length}</Text>
      <Text testID="last-day">{firstLive && isLastDay(firstLive, now) ? "last day" : "later"}</Text>
      <Text testID="upcoming">{groups.upcoming.length}</Text>
      <Text testID="closed">{groups.closed.length}</Text>
      <Button title="New event" onPress={onNewEvent} />
      <Button title="Scan" onPress={onScan} />
      <Button title="Refresh" onPress={onRefresh} />
      {firstLive ? <Button title="Open roll" onPress={() => onOpenEvent(firstLive)} /> : null}
    </View>
  );
};

const testClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });

const renderHome = async (client = testClient()) => {
  return render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  mockFindAll.mockReset().mockResolvedValue({ data: { data: [] } });
  mockNavigate.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test("groups the rolls by gallery state", async () => {
  mockFindAll.mockResolvedValue({
    data: {
      data: [
        buildEvent({ id: "open", galleryState: "OPEN" }),
        buildEvent({ id: "upcoming", galleryState: "UPCOMING" }),
        buildEvent({ id: "closed", galleryState: "CLOSED" }),
      ],
    },
  });
  await renderHome();
  await screen.findByText("Loaded");
  expect(screen.getByTestId("live")).toHaveTextContent("1");
  expect(screen.getByTestId("upcoming")).toHaveTextContent("1");
  expect(screen.getByTestId("closed")).toHaveTextContent("1");
});

test("routes to create, to the scanner and to a roll's page", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ id: "roll-7", galleryState: "OPEN" })] } });
  await renderHome();
  await screen.findByText("Loaded");
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "New event" }));
  expect(mockNavigate).toHaveBeenCalledWith("/events/create");
  await user.press(screen.getByRole("button", { name: "Scan" }));
  expect(mockNavigate).toHaveBeenCalledWith("/join");
  await user.press(screen.getByRole("button", { name: "Open roll" }));
  expect(mockNavigate).toHaveBeenCalledWith("/events/roll-7");
});

test("a gateway error says Everglow can't be reached, without alerting or calling the phone offline", async () => {
  mockFindAll.mockRejectedValue(createApiError("gateway", { status: 503 }));
  await renderHome();
  await waitFor(() => expect(screen.getByTestId("offline")).toHaveTextContent("unreachable"));
  // Nothing saved to show, so it is Home's failed load.
  expect(screen.getByTestId("load-failed")).toHaveTextContent("failed");
  expect(Alert.alert).not.toHaveBeenCalled();
});

test("without a network it is offline at once: the query waits instead of failing", async () => {
  onlineManager.setOnline(false);
  try {
    await renderHome();
    expect(screen.getByTestId("offline")).toHaveTextContent("offline");
    expect(screen.getByTestId("load-failed")).toHaveTextContent("offline");
    expect(mockFindAll).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  } finally {
    onlineManager.setOnline(true);
  }
});

describe("an event that closes while Home is open", () => {
  const MINUTE = 60_000;
  /** Lets time pass a minute at a time, since React only renders after each `act`. */
  const pass = async (ms: number) => {
    for (let left = ms; left >= 0; left -= MINUTE) {
      await act(async () => void (await jest.advanceTimersByTimeAsync(Math.min(left, MINUTE))));
      if (left === MINUTE) break;
    }
  };
  beforeEach(() => jest.useFakeTimers({ advanceTimers: true }));
  afterEach(() => jest.useRealTimers());

  test("moves below at once, and Home asks every minute until the API answers", async () => {
    const event = buildEvent({ galleryClosesAt: new Date(Date.now() + MINUTE / 2).toISOString() });
    mockFindAll.mockResolvedValue({ data: { data: [event] } });
    await renderHome();
    await waitFor(() => expect(screen.getByTestId("live")).toHaveTextContent("1"));
    mockFindAll.mockClear().mockRejectedValue(createConnectionError(new Error("Network request failed")));

    await pass(MINUTE);
    expect(screen.getByTestId("closed")).toHaveTextContent("1");
    await pass(5 * MINUTE);
    expect(screen.getByTestId("closed")).toHaveTextContent("1");
    expect(mockFindAll.mock.calls.length).toBeGreaterThan(3);
    expect(mockFindAll.mock.calls.length).toBeLessThanOrEqual(7);

    // Nothing in the background, also when the API last said it is still open.
    mockFindAll.mockResolvedValue({ data: { data: [event] } });
    await pass(MINUTE);
    mockFindAll.mockClear();
    await act(async () => focusManager.setFocused(false));
    await pass(20 * MINUTE);
    expect(mockFindAll).not.toHaveBeenCalled();
    await act(async () => focusManager.setFocused(undefined));

    // Its date was moved: it is back, and Home asks no more.
    const moved = { ...event, galleryClosesAt: new Date(Date.now() + 3000 * MINUTE).toISOString() };
    mockFindAll.mockResolvedValue({ data: { data: [moved] } });
    await pass(MINUTE);
    expect(screen.getByTestId("live")).toHaveTextContent("1");
    mockFindAll.mockClear();
    await pass(60 * MINUTE);
    expect(mockFindAll).not.toHaveBeenCalled();
  });

  test.each([
    {
      way: "the app",
      comeBack: () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      },
    },
    { way: "Home from another page", comeBack: () => mockOnFocus.forEach((onFocus) => onFocus()) },
  ])("offline, it has moved below as soon as somebody comes back to $way", async ({ comeBack }) => {
    const event = buildEvent({ galleryClosesAt: new Date(Date.now() + MINUTE / 6).toISOString() });
    mockFindAll.mockResolvedValue({ data: { data: [event] } });
    await renderHome();
    await waitFor(() => expect(screen.getByTestId("live")).toHaveTextContent("1"));
    try {
      await act(async () => onlineManager.setOnline(false));
      // The time passes, but no timer has run yet.
      jest.setSystemTime(Date.now() + MINUTE / 2);
      expect(screen.getByTestId("live")).toHaveTextContent("1");
      await act(async () => comeBack());
      expect(screen.getByTestId("closed")).toHaveTextContent("1");
    } finally {
      await act(async () => {
        focusManager.setFocused(undefined);
        onlineManager.setOnline(true);
      });
    }
  });

  test("shows no alert for a question of its own that fails, only for one the person asked", async () => {
    const event = buildEvent({ galleryClosesAt: new Date(Date.now() + MINUTE / 2).toISOString() });
    mockFindAll.mockResolvedValue({ data: { data: [event] } });
    await renderHome();
    await waitFor(() => expect(screen.getByTestId("live")).toHaveTextContent("1"));
    mockFindAll.mockRejectedValue(createApiError("gateway", { status: 500 }));

    await pass(4.5 * MINUTE);
    expect(screen.getByTestId("closed")).toHaveTextContent("1");
    expect(Alert.alert).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Refresh"));
    await pass(100);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  test("on a network that never answers, asks once a minute and says so in one place, without an alert", async () => {
    const event = buildEvent({ galleryClosesAt: new Date(Date.now() + MINUTE / 2).toISOString() });
    mockFindAll.mockResolvedValue({ data: { data: [event] } });
    // The app's own client: how often it asks again is what this is about.
    await renderHome(makeQueryClient());
    await waitFor(() => expect(screen.getByTestId("live")).toHaveTextContent("1"));
    mockFindAll
      .mockClear()
      .mockImplementation(
        () =>
          new Promise((_resolve, reject) =>
            setTimeout(
              () => reject(toApiError({ request: {}, code: "ECONNABORTED", message: "timeout of 10000ms exceeded" })),
              10_000,
            ),
          ),
      );

    await pass(2 * MINUTE);
    for (let minute = 0; minute < 5; minute++) {
      expect(screen.getByTestId("offline")).toHaveTextContent("unreachable");
      expect(screen.getByTestId("closed")).toHaveTextContent("1");
      await pass(MINUTE);
    }
    expect(mockFindAll.mock.calls.length).toBeGreaterThan(4);
    expect(mockFindAll.mock.calls.length).toBeLessThanOrEqual(8);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

test("an unexpected failure with no list is Home's error state, not an alert", async () => {
  mockFindAll.mockRejectedValue(new Error("boom"));
  await renderHome();
  await waitFor(() => expect(screen.getByTestId("load-failed")).toHaveTextContent("failed"));
  expect(screen.getByTestId("offline")).toHaveTextContent("online");
  expect(Alert.alert).not.toHaveBeenCalled();
});

test("an unexpected failure behind a saved list keeps the list and raises an alert", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ id: "open", galleryState: "OPEN" })] } });
  await renderHome();
  await waitFor(() => expect(screen.getByTestId("live")).toHaveTextContent("1"));

  mockFindAll.mockRejectedValue(new Error("boom"));
  await fireEvent.press(screen.getByText("Refresh"));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn’t load your events", expect.any(String)));
  expect(screen.getByTestId("live")).toHaveTextContent("1");
  expect(screen.getByTestId("load-failed")).toHaveTextContent("ok");
});

const DAY_MS = 24 * 60 * 60 * 1000;
const closesIn = (ms: number) => ({
  data: { data: [buildEvent({ galleryState: "OPEN", galleryClosesAt: new Date(Date.now() + ms).toISOString() })] },
});

test("a last day that starts while Home is open starts counting down", async () => {
  jest.useFakeTimers();
  try {
    mockFindAll.mockResolvedValue(closesIn(DAY_MS + 90 * 1000));
    await renderHome();
    await screen.findByText("Loaded");
    expect(screen.getByTestId("last-day")).toHaveTextContent("later");

    await act(async () => jest.advanceTimersByTime(2 * 60 * 1000));

    expect(screen.getByTestId("last-day")).toHaveTextContent("last day");
  } finally {
    jest.useRealTimers();
  }
});

test("events that load long after Home opened are timed from when they loaded", async () => {
  jest.useFakeTimers();
  try {
    const answer = closesIn(DAY_MS + 5 * 60 * 1000);
    let load: (events: typeof answer) => void = () => undefined;
    mockFindAll.mockReturnValue(new Promise((resolve) => (load = resolve)));
    await renderHome();

    await act(async () => jest.advanceTimersByTime(10 * 60 * 1000));
    await act(async () => load(answer));
    await screen.findByText("Loaded");

    expect(screen.getByTestId("last-day")).toHaveTextContent("last day");
  } finally {
    jest.useRealTimers();
  }
});

test("fetches the rolls again once a roll's last day runs out", async () => {
  jest.useFakeTimers();
  try {
    const closesAt = new Date(Date.now() + 90 * 1000).toISOString();
    mockFindAll.mockResolvedValue({
      data: { data: [buildEvent({ galleryState: "OPEN", galleryClosesAt: closesAt })] },
    });
    await renderHome();
    await screen.findByText("Loaded");
    expect(mockFindAll).toHaveBeenCalledTimes(1);

    await act(async () => jest.advanceTimersByTime(60 * 1000));
    expect(mockFindAll).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(60 * 1000));

    await waitFor(() => expect(mockFindAll).toHaveBeenCalledTimes(2));
  } finally {
    jest.useRealTimers();
  }
});
