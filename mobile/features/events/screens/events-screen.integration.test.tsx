import "../testing/native-mocks";
import { createApiError, createSignInCheckError } from "@/lib/api/errors";
// Integration tests compose the real screen with its data provider.
// eslint-disable-next-line no-restricted-imports
import { dehydrate, hydrate, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { AccessibilityInfo, Alert } from "react-native";
import EventsScreen from "./events-screen";
import { LEAVE_MOTION, LEAVE_SETTLE_MS, handOverLeftEvent, takeLeftEvent } from "../lib/left-event";
// The saved session is seeded under the keys Home reads, as an offline launch would.
// eslint-disable-next-line no-restricted-imports
import { eventsKeys } from "../api/keys";
import { formatSavedAt } from "@/lib/format-date";
import { buildEvent, deferred } from "../testing/fixtures";

const mockFindAll = jest.fn();
const mockListPhotos = jest.fn();
const mockNavigate = jest.fn();
let mockUser: { id: string; details?: { name?: string; avatarUrl?: string | null } } | null = { id: "user-1" };
let mockFocused = true;
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindAll: (...args: unknown[]) => mockFindAll(...args),
  photosControllerListPhotos: (...args: unknown[]) => mockListPhotos(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("expo-router", () => {
  return {
    useRouter: () => ({ navigate: mockNavigate }),
    useFocusEffect: (callback: () => void) => {
      const { useEffect } = jest.requireActual<typeof import("react")>("react");
      const focused = mockFocused;
      useEffect(() => {
        if (focused) return callback();
      }, [callback, focused]);
    },
  };
});

const testClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });

const renderScreen = async (client = testClient()) => {
  const tree = () => (
    <QueryClientProvider client={client}>
      <EventsScreen />
    </QueryClientProvider>
  );
  const result = await render(tree());
  return { rerender: () => result.rerender(tree()) };
};

beforeEach(() => {
  takeLeftEvent();
  mockUser = { id: "user-1" };
  mockFocused = true;
  mockFindAll.mockReset().mockResolvedValue({ data: { data: [] } });
  mockListPhotos.mockReset().mockResolvedValue({ data: { data: { items: [], nextCursor: null } } });
  mockNavigate.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("shows the card placeholders while loading, then the first-run empty state", async () => {
  const pending = deferred<unknown>();
  mockFindAll.mockReturnValue(pending.promise);
  await renderScreen();
  expect(screen.getByTestId("home-loading")).toBeOnTheScreen();
  expect(screen.queryByText(/^No events yet\./)).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Filter" })).not.toBeOnTheScreen();
  pending.resolve({ data: { data: [] } });
  expect(await screen.findByText(/^No events yet\./)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Start an event" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Join with an invite" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Filter" })).not.toBeOnTheScreen();
});

test("the header is the shared bar, with Filter and then the profile picture, whose touch areas don't meet", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent()] } });
  await renderScreen();
  await screen.findByRole("button", { name: "Filter" });
  expect(within(screen.getByTestId("top-bar-start")).getByText("Everglow")).toBeOnTheScreen();
  // A screen reader goes through them in this order.
  const [filter, profile, ...others] = within(screen.getByTestId("top-bar-end")).getAllByRole("button");
  expect([filter, profile].map((button) => button.props.accessibilityLabel)).toEqual(["Filter", "Your profile"]);
  expect(others).toHaveLength(0);
  // The picture is 35 points and stands 10.5 to the right of Filter, which reaches only up and down.
  expect(profile.props.hitSlop).toEqual({ top: 8, bottom: 8, left: 5, right: 12 });
  expect(filter.props.hitSlop).toEqual({ top: 8, bottom: 8 });
  for (const button of [filter, profile]) expect(button).toHaveProp("className", expect.stringContaining("active:"));
  // The bar's sides are as wide as the name, so a name that keeps growing with the text size pushes the picture out.
  expect(screen.getByText("Everglow")).toHaveProp("maxFontSizeMultiplier", 1.4);
});

test("starts a roll from the first-run screen", async () => {
  await renderScreen();
  await screen.findByText(/^No events yet\./);
  await userEvent.setup().press(screen.getByRole("button", { name: "Start an event" }));
  expect(mockNavigate).toHaveBeenCalledWith("/events/create");
});

test("lists the rolls, groups the closed ones, and opens a roll", async () => {
  mockFindAll.mockResolvedValue({
    data: {
      data: [
        buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN", galleryClosesAt: null }),
        buildEvent({ id: "up-1", title: "Friday at Sully’s", galleryState: "UPCOMING" }),
        buildEvent({ id: "done-1", title: "Lake weekend", galleryState: "CLOSED" }),
      ],
    },
  });
  await renderScreen();
  await screen.findByText("Sam & Jo’s wedding");
  expect(screen.getByRole("button", { name: "Filter" })).toBeOnTheScreen();
  expect(screen.getByText("Friday at Sully’s")).toBeOnTheScreen();
  expect(screen.getByText("Lake weekend")).toBeOnTheScreen();
  expect(screen.getByText("Photos removed")).toBeOnTheScreen();
  // The grain is drawn before the cards, so it stays behind them.
  const layers = screen.getAllByTestId(/^(film-grain|event-card)$/, { includeHiddenElements: true });
  expect(layers.map((layer) => layer.props.testID).lastIndexOf("film-grain")).toBe(0);

  await userEvent.setup().press(screen.getByRole("button", { name: "Filter" }));
  expect(await screen.findByTestId("home-events-filters-sheet")).toBeOnTheScreen();
  expect(screen.getByText("Filter / Sort")).toBeOnTheScreen();
  expect(screen.getByText("Status")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Apply" })).toBeOnTheScreen();
  const [dismiss] = screen.getAllByRole("button", { name: "Dismiss filters" });
  await userEvent.setup().press(dismiss);
  await waitFor(() => expect(screen.queryByTestId("home-events-filters-sheet")).not.toBeOnTheScreen());

  await userEvent.setup().press(screen.getByRole("button", { name: /Sam & Jo’s wedding/ }));
  expect(mockNavigate).toHaveBeenCalledWith("/events/live-1");
});

test("filters the list by status and shows no-matches when nothing fits", async () => {
  mockFindAll.mockResolvedValue({
    data: {
      data: [
        buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN", accessLevel: "ORGANIZER" }),
        buildEvent({ id: "up-1", title: "Friday at Sully’s", galleryState: "UPCOMING", accessLevel: "PARTICIPANT" }),
        buildEvent({ id: "done-1", title: "Lake weekend", galleryState: "CLOSED", accessLevel: "VIEWER" }),
      ],
    },
  });
  await renderScreen();
  await screen.findByText("Sam & Jo’s wedding");
  // Only the funnel, until a filter is on.
  const filter = screen.getByRole("button", { name: "Filter", selected: false });
  expect(filter).toHaveTextContent("");

  const user = userEvent.setup();
  await user.press(filter);
  await screen.findByTestId("home-events-filters-sheet");
  await user.press(screen.getByRole("button", { name: "Filter by Open" }));
  await user.press(screen.getByRole("button", { name: "Apply" }));

  expect(screen.getByRole("button", { name: "Filter", selected: true })).toHaveTextContent("On");
  expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(screen.queryByText("Friday at Sully’s")).not.toBeOnTheScreen();
  expect(screen.queryByText("Lake weekend")).not.toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Filter" }));
  await screen.findByTestId("home-events-filters-sheet");
  await user.press(screen.getByRole("button", { name: "Filter by Viewer" }));
  await user.press(screen.getByRole("button", { name: "Apply" }));

  const empty = await screen.findByTestId("home-filters-empty");
  expect(empty).toBeOnTheScreen();
  expect(screen.getByText(/^No matching events\./)).toBeOnTheScreen();
  await user.press(within(empty).getByRole("button", { name: "Clear filters" }));
  expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(screen.getByText("Friday at Sully’s")).toBeOnTheScreen();
});

test("says photos were removed only when a closed event had opened", async () => {
  const early = buildEvent({
    id: "early",
    title: "Autumn dinner",
    galleryState: "CLOSED",
    galleryOpensAt: "2026-10-10T04:00:00.000Z",
    galleryClosesAt: "2026-09-24T19:00:00.000Z",
  });
  const live = buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN" });
  mockFindAll.mockResolvedValue({ data: { data: [live, early] } });
  await renderScreen();

  expect(await screen.findByText("Autumn dinner")).toBeOnTheScreen();
  expect(screen.getByText("Closed · 1")).toBeOnTheScreen();
  expect(screen.queryByText("Photos removed")).toBeNull();
});

test("doesn't say photos were removed when the only closed event is under review", async () => {
  const kept = buildEvent({ id: "kept", title: "Lake weekend", galleryState: "CLOSED", status: "UNDER_REVIEW" });
  const live = buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN" });
  mockFindAll.mockResolvedValue({ data: { data: [live, kept] } });
  await renderScreen();

  expect(await screen.findByText("Closed · 1")).toBeOnTheScreen();
  expect(screen.queryByText("Photos removed")).toBeNull();
});

test("hides the closed separator when the filtered list is closed-only", async () => {
  mockFindAll.mockResolvedValue({
    data: {
      data: [
        buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN" }),
        buildEvent({ id: "done-1", title: "Lake weekend", galleryState: "CLOSED" }),
      ],
    },
  });
  await renderScreen();
  await screen.findByText("Sam & Jo’s wedding");
  expect(screen.getByText("Photos removed")).toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Filter" }));
  await screen.findByTestId("home-events-filters-sheet");
  await user.press(screen.getByRole("button", { name: "Filter by Closed" }));
  await user.press(screen.getByRole("button", { name: "Apply" }));

  expect(await screen.findByText("Lake weekend")).toBeOnTheScreen();
  expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
  expect(screen.queryByText("Photos removed")).not.toBeOnTheScreen();
});

test("lists open events without loading their photos", async () => {
  mockFindAll.mockResolvedValue({
    data: {
      data: [
        buildEvent({ id: "live-1", title: "Sam & Jo’s wedding", galleryState: "OPEN", galleryClosesAt: null }),
        buildEvent({ id: "up-1", title: "Friday at Sully’s", galleryState: "UPCOMING" }),
        buildEvent({ id: "done-1", title: "Lake weekend", galleryState: "CLOSED" }),
      ],
    },
  });
  await renderScreen();
  await screen.findByText("Sam & Jo’s wedding");

  expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(mockListPhotos).not.toHaveBeenCalled();
});

test("a long list only mounts the cards near the screen", async () => {
  const events = Array.from({ length: 40 }, (_, index) =>
    buildEvent({ id: `event-${index}`, title: `Event ${index}` }),
  );
  mockFindAll.mockResolvedValue({ data: { data: events } });
  await renderScreen();
  await screen.findByText("Event 0");

  expect(screen.getAllByTestId("event-card").length).toBeLessThanOrEqual(10);
});

test("adds a new event from the rolls list", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await renderScreen();
  await screen.findByText("Nadia turns 30");
  await userEvent.setup().press(screen.getByRole("button", { name: "New event" }));
  expect(mockNavigate).toHaveBeenCalledWith("/events/create");
});

test("with nothing saved, says Everglow can't be reached, not that the phone is offline", async () => {
  mockFindAll.mockRejectedValue(createApiError("gateway", { status: 503 }));
  await renderScreen();
  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "New event" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
  expect(screen.queryByText(/^No events yet\./)).not.toBeOnTheScreen();
  expect(Alert.alert).not.toHaveBeenCalled();
});

test("a server error with no saved list says so with Try again, not No events yet", async () => {
  mockFindAll.mockRejectedValue(createApiError("server", { status: 500 }));
  await renderScreen();
  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(screen.queryByText(/^No events yet\./)).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /Start an event/i })).not.toBeOnTheScreen();
  expect(Alert.alert).not.toHaveBeenCalled();

  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Nadia turns 30")).toBeOnTheScreen();
  expect(screen.queryByText("Didn’t load")).not.toBeOnTheScreen();
});

test("a login that can't be checked keeps the saved events and says so, not that there is no connection", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await renderScreen();
  await screen.findByText("Nadia turns 30");
  mockFindAll.mockRejectedValue(createSignInCheckError(new Error("Auth0 is busy")));
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  await waitFor(() =>
    expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/check your sign-in/)),
  );
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
});

test("keeps the saved events on screen when Everglow stops answering, and says that", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await renderScreen();
  await screen.findByText("Nadia turns 30");
  mockFindAll.mockRejectedValue(createApiError("gateway", { status: 503 }));
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  expect(await screen.findByText("Showing what’s saved")).toBeOnTheScreen();
  expect(screen.getByText("Can’t reach Everglow")).toBeOnTheScreen();
  expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  expect(screen.queryByText("Back online to start an event")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "New event" })).toBeEnabled();
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  // Each event says when it was loaded, in place of its timing.
  expect(screen.getByText(/^as of \d\d:\d\d$/)).toBeOnTheScreen();
});

describe("opened offline from the rolls saved on the phone", () => {
  afterEach(async () => {
    await act(async () => onlineManager.setOnline(true));
  });

  /** Home's events as the last launch with a network saved them, a day ago. */
  const savedClient = (events: ReturnType<typeof buildEvent>[]) => {
    const source = testClient();
    const savedAt = Date.now() - 24 * 60 * 60 * 1000;
    source.setQueryData(eventsKeys.list("user-1"), events, { updatedAt: savedAt });
    // Kept until the screen mounts, as after a launch.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    hydrate(client, dehydrate(source));
    source.clear();
    return { client, savedAt };
  };

  test("shows the saved rolls with the offline marker and the day they were loaded, without asking the API", async () => {
    const { client, savedAt } = savedClient([buildEvent({ title: "Sam & Jo’s wedding", galleryClosesAt: null })]);
    onlineManager.setOnline(false);

    await renderScreen(client);

    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.getByText("No connection")).toBeOnTheScreen();
    expect(screen.getByText("Showing what’s saved")).toBeOnTheScreen();
    expect(screen.getByText(`as of ${formatSavedAt(savedAt)}`)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "New event" })).toBeDisabled();
    expect(screen.getByText("Back online to start an event")).toBeOnTheScreen();
    expect(mockFindAll).not.toHaveBeenCalled();
    expect(mockListPhotos).not.toHaveBeenCalled();
  });

  test("puts an event with the closed ones once its closing time has passed", async () => {
    const { client } = savedClient([
      buildEvent({ id: "over", title: "Harbour picnic", galleryClosesAt: new Date(Date.now() - 60_000).toISOString() }),
      buildEvent({ id: "on", title: "Sam & Jo’s wedding", galleryClosesAt: null }),
    ]);
    onlineManager.setOnline(false);

    await renderScreen(client);

    const [first, second] = await screen.findAllByTestId("event-card");
    expect(within(first).getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(within(second).getByText("Harbour picnic")).toBeOnTheScreen();
    expect(within(second).getByText("Closed")).toBeOnTheScreen();
  });

  test("loads the rolls again once the network is back, and the marker goes", async () => {
    const { client } = savedClient([buildEvent({ title: "Sam & Jo’s wedding", galleryClosesAt: null })]);
    mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30", galleryClosesAt: null })] } });
    onlineManager.setOnline(false);
    await renderScreen(client);
    await screen.findByText("No connection");

    await act(async () => onlineManager.setOnline(true));

    expect(await screen.findByText("Nadia turns 30")).toBeOnTheScreen();
    expect(screen.queryByText("No connection")).not.toBeOnTheScreen();
  });
});

const leftWedding = () => ({
  event: buildEvent({ id: "event-left", title: "Sam & Jo’s wedding" }),
  photos: [{ uri: "https://example.com/left.jpg", cacheKey: "photo:left:thumbnail" }],
});
/** Until the card has gone and the list has settled, with room for a slow runner. */
const SETTLED = { timeout: LEAVE_MOTION.holdMs + LEAVE_SETTLE_MS + 2000 };

test("the roll you left keeps its place, then goes, once", async () => {
  handOverLeftEvent(leftWedding());
  // The list no longer has the roll: leaving refetched it before Home came back.
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ id: "event-2", title: "Nadia turns 30" })] } });
  const view = await renderScreen();
  const card = await screen.findByRole("button", { name: /^Sam & Jo’s wedding, / });
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  // It can't be opened while it goes, and its strip isn't fetched again.
  await userEvent.setup().press(card);
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockListPhotos).not.toHaveBeenCalledWith(expect.objectContaining({ path: { eventId: "event-left" } }));

  await waitFor(() => expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen(), SETTLED);
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  // Its going is the confirmation: no note follows.
  expect(screen.queryByRole("alert")).not.toBeOnTheScreen();

  // Once: coming back to Home again doesn't bring the card back.
  mockFocused = false;
  await view.rerender();
  mockFocused = true;
  await view.rerender();
  expect(screen.queryByRole("button", { name: /^Sam & Jo’s wedding, / })).not.toBeOnTheScreen();
});

test("with Reduce Motion the roll you left is simply gone", async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ id: "event-2", title: "Nadia turns 30" })] } });
  const view = await renderScreen();
  await screen.findByText("Nadia turns 30");
  // Home was already on screen, with the setting read, before you came back to it.
  handOverLeftEvent(leftWedding());
  mockFocused = false;
  await view.rerender();
  mockFocused = true;
  await view.rerender();

  expect(screen.queryByRole("button", { name: /^Sam & Jo’s wedding, / })).not.toBeOnTheScreen();
  await new Promise((resolve) => setTimeout(resolve, LEAVE_MOTION.holdMs + LEAVE_SETTLE_MS));
  expect(screen.queryByRole("button", { name: /^Sam & Jo’s wedding, / })).not.toBeOnTheScreen();
  expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
});

test("Home reached any other way has no roll going", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ id: "event-2", title: "Nadia turns 30" })] } });
  const view = await renderScreen();
  await screen.findByText("Nadia turns 30");
  mockFocused = false;
  await view.rerender();
  mockFocused = true;
  await view.rerender();
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  await new Promise((resolve) => setTimeout(resolve, LEAVE_MOTION.holdMs + LEAVE_SETTLE_MS));
  expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
});

test("opens the lab card from the header avatar", async () => {
  await renderScreen();
  expect(screen.getByRole("header", { name: "Everglow" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Your profile" }));
  expect(mockNavigate).toHaveBeenCalledWith("/account-settings");
});

test("opens the scanner from the first-run join leader", async () => {
  await renderScreen();
  await screen.findByText(/^No events yet\./);
  expect(screen.queryByRole("button", { name: "Scan an invite" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Join with an invite" }));
  expect(mockNavigate).toHaveBeenLastCalledWith("/join");
});

test("opens the scanner from Join next to New event once there are events", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await renderScreen();
  await screen.findByText("Nadia turns 30");
  expect(screen.getByRole("button", { name: "New event" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Scan an invite" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Join" }));
  expect(mockNavigate).toHaveBeenLastCalledWith("/join");
});

test("pull-to-refresh retains current rolls until the refreshed list arrives", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await renderScreen();
  await screen.findByText("Nadia turns 30");
  const pending = deferred<unknown>();
  mockFindAll.mockReturnValue(pending.promise);
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  await waitFor(() => expect(screen.getByTestId("home-refresh")).toHaveProp("refreshing", true));
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  pending.resolve({ data: { data: [buildEvent({ title: "Updated roll" })] } });
  expect(await screen.findByText("Updated roll")).toBeOnTheScreen();
  await waitFor(() => expect(screen.getByTestId("home-refresh")).toHaveProp("refreshing", false));
});

test("surfaces an unexpected fetch error and recovers on pull-to-refresh", async () => {
  mockFindAll.mockRejectedValue(new Error("boom"));
  await renderScreen();
  expect(await screen.findByText("Didn’t load")).toBeOnTheScreen();
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  expect(await screen.findByText("Nadia turns 30")).toBeOnTheScreen();
});

test("does not fetch without a signed-in user", async () => {
  mockUser = null;
  await renderScreen();
  expect(screen.getByText(/^No events yet\./)).toBeOnTheScreen();
  await fireEvent(screen.getByTestId("home-refresh"), "refresh");
  expect(mockFindAll).not.toHaveBeenCalled();
});

test("refreshes on returning to Home", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  const { rerender } = await renderScreen();
  await screen.findByText("Nadia turns 30");
  mockFocused = false;
  await rerender();
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Created on another page" })] } });
  mockFocused = true;
  await rerender();
  expect(await screen.findByText("Created on another page")).toBeOnTheScreen();
});

test("coming back to Home refetches without the pull-to-refresh spinner", async () => {
  mockFindAll.mockResolvedValue({ data: { data: [buildEvent({ title: "Nadia turns 30" })] } });
  const { rerender } = await renderScreen();
  await screen.findByText("Nadia turns 30");
  mockFocused = false;
  await rerender();
  const pending = deferred<unknown>();
  mockFindAll.mockClear().mockReturnValue(pending.promise);
  mockFocused = true;
  await rerender();

  await waitFor(() => expect(mockFindAll).toHaveBeenCalled());
  // The query has said it is fetching by now; nobody pulled, so the list stays where it is.
  await act(async () => undefined);
  expect(screen.getByTestId("home-refresh")).toHaveProp("refreshing", false);

  pending.resolve({ data: { data: [buildEvent({ title: "Created on another page" })] } });
  expect(await screen.findByText("Created on another page")).toBeOnTheScreen();
});
