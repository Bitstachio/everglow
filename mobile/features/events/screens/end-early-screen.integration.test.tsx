import "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import EndEarlyScreen from "./end-early-screen";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
// Inspect what the cut refreshes at the integration boundary.
// eslint-disable-next-line no-restricted-imports
import { eventsKeys } from "../api/keys";
import { profileKeys } from "@/features/profile/api/keys";
import { pressTwice } from "@/testing/press-twice";
import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockDeactivate = jest.fn();
const mockLimits = jest.fn();
const mockBack = jest.fn();

let mockUser: { id: string } | null = { id: "user-1" };

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerDeactivate: (...args: unknown[]) => mockDeactivate(...args),
  usersControllerGetMyLimits: (...args: unknown[]) => mockLimits(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("expo-router", () => ({
  router: { dismissTo: jest.fn() },
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => ({ id: "event-1" }),
  useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect: jest.fn(),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const clients: QueryClient[] = [];

/** How many events they created that still count, of the plan's limit. */
const running = (activeEvents: number, limit: number | null = 2) => ({
  data: { data: { plan: "FREE", limits: { activeEvents: limit }, usage: { activeEvents }, nextClosingEvent: null } },
});

const openEvent = (overrides: Parameters<typeof buildEvent>[0] = {}) =>
  buildEvent({ galleryState: "OPEN", photoCount: 148, usage: { members: 24, storageBytes: "0" }, ...overrides });

const renderScreen = async ({ event = openEvent(), participants = [buildParticipant()] } = {}) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  mockFindOne.mockResolvedValue({ data: { data: event } });
  mockGetParticipants.mockResolvedValue({ data: { data: participants } });
  await render(
    <QueryClientProvider client={client}>
      <EndEarlyScreen />
    </QueryClientProvider>,
  );
  return client;
};

beforeEach(() => {
  mockUser = { id: "user-1" };
  mockFindOne.mockReset();
  mockGetParticipants.mockReset();
  mockDeactivate.mockReset();
  mockLimits.mockReset().mockResolvedValue(running(1));
  mockBack.mockReset();
});

afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
});

describe("what it says", () => {
  // Fri, 3 Jul in the afternoon at the event.
  beforeEach(() => jest.useFakeTimers({ now: new Date("2026-07-03T15:00:00.000Z"), advanceTimers: true }));
  afterEach(() => jest.useRealTimers());
  const stays = (day: string) => `The photos stay until ${day} so everyone can save them, then they’re removed.`;

  test("nobody can add or join from now, the photos stay until tomorrow, and the others are told", async () => {
    await renderScreen({ event: openEvent({ galleryClosesAt: "2026-07-14T23:59:59.999Z" }) });

    expect(await screen.findByText("Organizers only")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "End event now?" })).toBeOnTheScreen();
    expect(
      screen.getByText(
        `Nobody can add photos or join from now. ${stays("Sat, 4 Jul")} We tell everyone who allows notifications. The event and its 24 people stay.`,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText("Can’t be undone.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Keep open" })).toBeOnTheScreen();
  });

  test.each([
    ["the day after tomorrow", "2026-07-05T23:59:59.999Z"],
    ["never", null],
  ])("the others are told when it would have closed %s", async (_, galleryClosesAt) => {
    await renderScreen({ event: openEvent({ galleryClosesAt }) });
    expect(await screen.findByText(/We tell everyone who allows notifications\./)).toBeOnTheScreen();
  });

  test("the others are told while Everglow reviews it too", async () => {
    await renderScreen({
      event: openEvent({ galleryClosesAt: "2026-07-14T23:59:59.999Z", status: "UNDER_REVIEW" }),
    });
    expect(await screen.findByText(/We tell everyone who allows notifications\./)).toBeOnTheScreen();
    // Its photos are kept, hidden, until Everglow has decided.
    expect(
      screen.getByText(
        /The photos stay until Sat, 4 Jul so everyone can save them\. After that nobody can see them\. We tell/,
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/removed/)).toBeNull();
  });

  test("on the event's own last day, the photos stay only that day", async () => {
    await renderScreen({ event: openEvent({ galleryClosesAt: "2026-07-03T23:59:59.999Z" }) });
    expect(await screen.findByText(new RegExp(stays("Fri, 3 Jul")))).toBeOnTheScreen();
  });

  test.each<[string, Parameters<typeof openEvent>[0]]>([
    ["when nobody else is in it", { usage: { members: 1, storageBytes: "0" } }],
    ["when it closes tomorrow anyway", { galleryClosesAt: "2026-07-04T23:59:59.999Z" }],
    ["when it closes today anyway", { galleryClosesAt: "2026-07-03T23:59:59.999Z" }],
  ])("promises no message %s", async (_, overrides) => {
    await renderScreen({ event: openEvent({ galleryClosesAt: "2026-07-14T23:59:59.999Z", ...overrides }) });
    expect(await screen.findByText(/The photos stay until (Fri, 3|Sat, 4) Jul so/)).toBeOnTheScreen();
    expect(screen.queryByText(/We tell everyone/)).toBeNull();
  });
});

describe("the place it frees", () => {
  const spot = /The event and its 24 people stay\. You can start a new event right away\.$/;

  test.each<[string, Parameters<typeof openEvent>[0], ReturnType<typeof running>]>([
    ["an open event with photos", {}, running(2)],
    ["an event without photos", { photoCount: 0 }, running(2)],
    ["one that hasn't opened", { galleryState: "UPCOMING" }, running(2)],
    ["a plan with another limit", {}, running(5, 5)],
  ])("is said to whoever created it when they are at their limit: %s", async (_, overrides, limits) => {
    mockLimits.mockResolvedValue(limits);
    await renderScreen({ event: openEvent(overrides) });
    expect(await screen.findByText(spot)).toBeOnTheScreen();
  });

  test.each<[string, Parameters<typeof openEvent>[0], () => Promise<unknown>]>([
    ["they have room anyway", {}, async () => running(1)],
    ["their plan has no limit", {}, async () => running(2, null)],
    ["ending one isn't enough", {}, async () => running(3)],
    ["someone else created it", { creatorId: "user-2" }, async () => running(2)],
    ["the limits haven't loaded", {}, () => new Promise(() => {})],
    ["the limits failed to load", {}, async () => Promise.reject(createApiError("down", { status: 500 }))],
  ])("isn't promised when %s", async (_, overrides, limits) => {
    mockLimits.mockImplementation(limits);
    await renderScreen({ event: openEvent(overrides) });
    expect(await screen.findByText(/The event and its 24 people stay\.$/)).toBeOnTheScreen();
    await act(async () => {});
    expect(screen.queryByText(/start a new event/)).not.toBeOnTheScreen();
  });

  test("isn't promised offline, or from limits that may be old", async () => {
    mockLimits.mockResolvedValue(running(2));
    const client = await renderScreen();
    expect(await screen.findByText(spot)).toBeOnTheScreen();

    await act(async () => onlineManager.setOnline(false));
    expect(screen.queryByText(/start a new event/)).not.toBeOnTheScreen();
    await act(async () => onlineManager.setOnline(true));
    expect(await screen.findByText(spot)).toBeOnTheScreen();

    mockLimits.mockReturnValue(new Promise(() => {}));
    await act(async () => void client.invalidateQueries({ queryKey: profileKeys.limits() }));
    await waitFor(() => expect(screen.queryByText(/start a new event/)).not.toBeOnTheScreen());
  });

  test("ending reads the limits again", async () => {
    mockDeactivate.mockResolvedValue({ data: { data: openEvent({ deactivatedAt: "2026-07-03T15:00:00.000Z" }) } });
    await renderScreen();
    await screen.findByRole("button", { name: "End now" });
    await waitFor(() => expect(mockLimits).toHaveBeenCalledTimes(1));
    await userEvent.setup().press(screen.getByRole("button", { name: "End now" }));
    await waitFor(() => expect(mockLimits).toHaveBeenCalledTimes(2));
  });
});

test("while it loads it can be closed, with the X it has afterwards", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockReturnValue(new Promise(() => {}));
  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  await render(
    <QueryClientProvider client={client}>
      <EndEarlyScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("cuts through the deactivate call, refreshes the roll and goes back to it", async () => {
  const client = await renderScreen();
  mockDeactivate.mockResolvedValue({ data: { data: openEvent({ galleryState: "CLOSED" }) } });
  const invalidate = jest.spyOn(client, "invalidateQueries");
  await userEvent.setup().press(await screen.findByRole("button", { name: "End now" }));

  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(mockDeactivate).toHaveBeenCalledWith({ path: { eventId: "event-1" }, throwOnError: true });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: eventsKeys.all });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: eventsKeys.detail("event-1") });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: eventsKeys.photos("event-1") });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: eventsKeys.participants("event-1") });
  // The roll closes under the screen as the cut lands; it goes back once, for the cut.
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("goes back once the API said yes, without waiting for the event to load again", async () => {
  await renderScreen();
  await screen.findByRole("button", { name: "End now" });
  mockFindOne.mockReturnValue(new Promise(() => {}));
  mockDeactivate.mockResolvedValue({ data: { data: openEvent({ deactivatedAt: "2026-07-03T15:00:00.000Z" }) } });
  await userEvent.setup().press(screen.getByRole("button", { name: "End now" }));

  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  await act(async () => {});
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("while the cut is on its way it can't be dismissed", async () => {
  await renderScreen();
  const pending = deferred<unknown>();
  mockDeactivate.mockReturnValue(pending.promise);
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: "End now" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Keep open" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  expect(mockBack).not.toHaveBeenCalled();
  pending.resolve({ data: { data: openEvent({ galleryState: "CLOSED" }) } });
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
});

test("a refused cut says why and stays", async () => {
  await renderScreen();
  mockDeactivate.mockRejectedValue(createApiError("Only organizers can do that.", { status: 403 }));
  await userEvent.setup().press(await screen.findByRole("button", { name: "End now" }));

  expect(await screen.findByText("Only organizers can do that.")).toBeOnTheScreen();
  expect(mockBack).not.toHaveBeenCalled();
});

test("Keep open goes back without cutting", async () => {
  await renderScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: "Keep open" }));
  expect(mockBack).toHaveBeenCalled();
  expect(mockDeactivate).not.toHaveBeenCalled();
});

test("an upcoming roll has no photos to remove or save", async () => {
  await renderScreen({ event: openEvent({ galleryState: "UPCOMING", photoCount: 0 }) });

  expect(
    await screen.findByText(
      "Ending closes the gallery now. Nobody can add photos or join. The event and its 24 people stay.",
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/photos stay until|We tell everyone/)).toBeNull();
  expect(screen.getByText("Can’t be undone.")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
});

test("a suspended roll's photos stay hidden, and none is said to go", async () => {
  await renderScreen({ event: openEvent({ status: "SUSPENDED", photoCount: 0 }) });

  expect(
    await screen.findByText(
      "Ending closes the gallery now. Nobody can add photos or join. Its photos stay hidden. The event and its 24 people stay.",
    ),
  ).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
});

test("sends anyone but an organizer back", async () => {
  await renderScreen({ event: openEvent({ accessLevel: "PARTICIPANT" }) });
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /^Cut it/ })).toBeNull();
});

test("opens on the event alone, without loading its people", async () => {
  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  expect(await screen.findByRole("button", { name: "End now" })).toBeOnTheScreen();
  expect(mockGetParticipants).not.toHaveBeenCalled();
});

test.each<[string, Parameters<typeof openEvent>[0]]>([
  ["closed", { galleryState: "CLOSED" }],
  ["been ended", { deactivatedAt: "2026-07-03T15:00:00.000Z" }],
])("a roll that has already %s goes back", async (_, overrides) => {
  await renderScreen({ event: openEvent(overrides) });
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
});

const renderFailing = async (error: unknown) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockRejectedValue(error);
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  await render(
    <QueryClientProvider client={client}>
      <EndEarlyScreen />
    </QueryClientProvider>,
  );
};

test("an event that fails to load says so in place and retries, instead of going back", async () => {
  await renderFailing(createApiError("Server error", { status: 500 }));

  expect(await screen.findByRole("header", { name: "Couldn’t load this event" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(mockBack).not.toHaveBeenCalled();

  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "OPEN" }) } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen());
  expect(mockBack).not.toHaveBeenCalled();
});

test("when Everglow can't be reached it says so, and the X leaves", async () => {
  await renderFailing(createConnectionError(new Error("Network request failed")));

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("two quick taps end the event once", async () => {
  mockDeactivate.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  await pressTwice(await screen.findByRole("button", { name: "End now" }));
  await waitFor(() => expect(mockDeactivate).toHaveBeenCalled());
  expect(mockDeactivate).toHaveBeenCalledTimes(1);
});

test("an event they're not in any more says so, without a Try again that can't help", async () => {
  await renderFailing(createApiError("Forbidden", { status: 403 }));

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Back to your events" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});

describe("ending that fails", () => {
  const confirm = async () => {
    const answer = deferred<never>();
    mockDeactivate.mockReturnValue(answer.promise);
    const client = await renderScreen({ event: openEvent({ title: "Lake weekend" }) });
    await userEvent.setup().press(await screen.findByRole("button", { name: "End now" }));
    await waitFor(() => expect(mockDeactivate).toHaveBeenCalledTimes(1));
    return { answer, client };
  };
  const noAnswer = toApiError({ request: {} });

  test.each([
    [
      "a server error",
      createApiError("down", { status: 500 }),
      [["Couldn’t end Lake weekend", "Something went wrong. Try again."]],
    ],
    [
      "no answer",
      noAnswer,
      [["We couldn’t confirm Lake weekend ended", "Check your connection, then open the event."]],
    ],
    ["an event they can't open any more", createApiError("no", { status: 404, code: "NOT_FOUND" }), []],
  ])("after swiping back: %s", async (_case, error, messages) => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    alert.mockClear();
    const { answer } = await confirm();
    await screen.unmount();
    await act(async () => answer.reject(error));
    expect(alert.mock.calls).toEqual(messages);
    alert.mockRestore();
  });

  test("a request that never left the phone gives the reason, not a maybe", async () => {
    const { answer } = await confirm();
    await act(async () => answer.reject(createConnectionError(new Error("offline"))));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  });

  test("no answer is said on the page, and the event is loaded again", async () => {
    const { answer } = await confirm();
    mockFindOne.mockClear();
    await act(async () => answer.reject(noAnswer));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t confirm the event ended. Check your connection.",
    );
    expect(mockFindOne).toHaveBeenCalled();
  });
});
