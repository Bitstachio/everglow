import { mockSafeAreaInsets } from "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import EventPeopleScreen from "./event-people-screen";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
// Reload a list as coming back to the app does.
// eslint-disable-next-line no-restricted-imports
import { eventsKeys } from "../api/keys";
import { pressTwice } from "@/testing/press-twice";
import { runAccountCleared } from "@/lib/account-cleared";
import { createApiError, createConnectionError, createSignInCheckError, toApiError } from "@/lib/api/errors";

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockUpdateAccess = jest.fn();
const mockRemove = jest.fn();
const mockBlock = jest.fn();
const mockUnblock = jest.fn();
const mockListRemoved = jest.fn();
const mockLetBackIn = jest.fn();
const mockBlocks = jest.fn();
const mockBack = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerUpdateParticipantAccess: (...args: unknown[]) => mockUpdateAccess(...args),
  eventsControllerRemoveParticipant: (...args: unknown[]) => mockRemove(...args),
  eventsControllerListBans: (...args: unknown[]) => mockListRemoved(...args),
  eventsControllerLiftBan: (...args: unknown[]) => mockLetBackIn(...args),
  blocksControllerList: (...args: unknown[]) => mockBlocks(...args),
  blocksControllerBlock: (...args: unknown[]) => mockBlock(...args),
  blocksControllerUnblock: (...args: unknown[]) => mockUnblock(...args),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("expo-router", () => ({
  router: { dismissTo: jest.fn() },
  useRouter: () => ({ back: mockBack, push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: "event-1" }),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const organizer = buildParticipant();
const grace = buildParticipant({
  userId: "user-2",
  name: "Grace Hopper",
  username: "grace",
  accessLevel: "PARTICIPANT",
});

const clients: QueryClient[] = [];

beforeEach(() => {
  mockSafeAreaInsets.mockReset();
  mockFindOne.mockReset();
  mockGetParticipants.mockReset();
  mockUpdateAccess.mockReset();
  mockBack.mockReset();
  mockListRemoved.mockReset().mockResolvedValue({ data: { data: { items: [] } } });
  mockLetBackIn.mockReset().mockResolvedValue({});
  mockBlocks.mockReset().mockResolvedValue({ data: { data: { items: [] } } });
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "OPEN" }) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, grace] } });
  mockUpdateAccess.mockResolvedValue({ data: { data: { ...grace, accessLevel: "ORGANIZER" } } });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  clients.splice(0).forEach((client) => client.clear());
});

const renderScreen = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <EventPeopleScreen />
    </QueryClientProvider>,
  );
};

test("making someone an organizer is one sheet: pick Organizer, read its warning, Save", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: "Change role" }));

  const organizerOption = await screen.findByRole("radio", { name: /^Organizer\. .*delete the whole event/ });
  await user.press(organizerOption);
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mockUpdateAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { eventId: "event-1", targetUserId: "user-2" },
        body: { accessLevel: "ORGANIZER" },
      }),
    ),
  );
  expect(screen.queryByRole("header", { name: "Make them an organizer?" })).not.toBeOnTheScreen();
});

test.each([
  { state: "open", event: { galleryState: "OPEN" }, photoCount: 8, meta: "Participant · 8 photos" },
  { state: "closed", event: { galleryState: "CLOSED" }, photoCount: 0, meta: "Participant" },
  { state: "suspended", event: { status: "SUSPENDED" }, photoCount: 0, meta: "Participant" },
] as const)("a person's sheet in an event that is $state says $meta", async ({ event, photoCount, meta }) => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent(event) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, photoCount }] } });
  await renderScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: /Grace Hopper/ }));

  expect(within(screen.getByTestId("person-menu")).getByText(meta)).toBeOnTheScreen();
  expect(screen.queryByText(/0 photos/)).not.toBeOnTheScreen();
});

test.each([
  { who: "a participant", accessLevel: "PARTICIPANT", photoCount: 0, meta: "Participant" },
  { who: "an organizer", accessLevel: "ORGANIZER", photoCount: 8, meta: "Participant · 8 photos" },
] as const)("to $who, the sheet of someone they blocked says $meta", async ({ accessLevel, photoCount, meta }) => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "OPEN", accessLevel }) } });
  mockGetParticipants.mockResolvedValue({
    data: { data: [organizer, { ...grace, isBlockedByCaller: true, photoCount }] },
  });
  await renderScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: /Grace Hopper/ }));

  expect(within(screen.getByTestId("person-menu")).getByText(meta)).toBeOnTheScreen();
});

test.each([
  { who: "neither", you: "PARTICIPANT", they: "PARTICIPANT", title: "You won’t see each other’s photos." },
  { who: "only you", you: "ORGANIZER", they: "PARTICIPANT", title: "They won’t see your photos." },
  { who: "only they", you: "PARTICIPANT", they: "ORGANIZER", title: "You won’t see their photos." },
  { who: "both", you: "ORGANIZER", they: "ORGANIZER", title: "You’ll still see each other’s photos here." },
] as const)("blocking says what is true when $who organize the event", async ({ you, they, title }) => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "OPEN", accessLevel: you }) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, accessLevel: they }] } });
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  const block = await screen.findByRole("button", { name: "Block" });
  // It works, so it isn't gray.
  expect(within(block).getByText("Block")).toHaveProp("className", expect.not.stringContaining("text-edge"));
  await user.press(block);

  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(
    screen.getByText(
      "They aren’t told. You both stay in the event and in People. An organizer still sees every photo in their event.",
    ),
  ).toBeOnTheScreen();
});

test.each([
  { state: "a closed event", event: { galleryState: "CLOSED" }, title: "You won’t see each other’s photos." },
  { state: "a suspended event", event: { status: "SUSPENDED" }, title: "You won’t see each other’s photos." },
  {
    state: "an upcoming event",
    event: { galleryState: "UPCOMING" },
    title: "You’ll still see each other’s photos here.",
  },
] as const)("blocking another organizer says what is true in $state", async ({ event, title }) => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ accessLevel: "ORGANIZER", ...event }) } });
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, accessLevel: "ORGANIZER" }] } });
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: "Block" }));
  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
});

test.each([
  { label: "blocking", action: /^Block/ },
  { label: "removing", action: /^Remove/ },
])("cancelling $label closes the sheet instead of returning to the person menu", async ({ action }) => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: action }));
  await user.press(await screen.findByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeOnTheScreen());
  expect(screen.queryByRole("button", { name: "Change role" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /^Report/ })).not.toBeOnTheScreen();
});

const changes = [
  {
    what: "a role change",
    ask: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.press(await screen.findByRole("button", { name: "Change role" }));
      await user.press(await screen.findByRole("radio", { name: /^Viewer/ }));
      await user.press(screen.getByRole("button", { name: "Save" }));
    },
    request: mockUpdateAccess,
    now: [organizer, { ...grace, accessLevel: "VIEWER" }],
    says: "We couldn’t confirm the role was changed",
    shows: () => expect(screen.getByRole("button", { name: /Grace Hopper.*Viewer/ })).toBeOnTheScreen(),
  },
  {
    what: "removing someone",
    ask: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.press(await screen.findByRole("button", { name: /^Remove/ }));
      await user.press(await screen.findByRole("button", { name: "Remove Grace" }));
    },
    request: mockRemove,
    now: [organizer],
    says: "We couldn’t confirm Grace Hopper was removed",
    shows: () => expect(screen.queryByRole("button", { name: /Grace Hopper/ })).not.toBeOnTheScreen(),
  },
];

test.each(changes)(
  "$what without an answer says so, and People shows whether it worked",
  async ({ ask, request, now, says, shows }) => {
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
    request.mockRejectedValue(toApiError({ request: {} }));
    mockGetParticipants.mockResolvedValue({ data: { data: now } });

    await ask(user);

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(says, "Check your connection, then look at People again."),
    );
    await waitFor(shows);
  },
);

test.each(changes)("$what that never left the phone gives the reason, not a maybe", async ({ ask, request }) => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  request.mockRejectedValue(createSignInCheckError(new Error("busy")));

  await ask(user);

  await waitFor(() =>
    expect(Alert.alert).toHaveBeenCalledWith(expect.stringMatching(/^Everglow can’t check your sign-in right now/)),
  );
});

test("a role change refused because you're no longer an organizer takes the organizer's actions away", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: "Change role" }));
  await user.press(await screen.findByRole("radio", { name: /^Viewer/ }));

  mockUpdateAccess.mockRejectedValue(createApiError("Only organizers can do that.", { status: 403 }));
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ accessLevel: "PARTICIPANT" }) } });
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Only organizers can do that."));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeOnTheScreen());
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  expect(await screen.findByRole("button", { name: /^Report/ })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Change role" })).not.toBeOnTheScreen();
});

test("a role change refused because you were taken off the event takes the organizer's actions away", async () => {
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: "Change role" }));
  await user.press(await screen.findByRole("radio", { name: /^Viewer/ }));

  const refused = createApiError("You are not on this event.", { status: 403, code: "FORBIDDEN" });
  mockUpdateAccess.mockRejectedValue(refused);
  mockFindOne.mockRejectedValue(refused);
  mockGetParticipants.mockRejectedValue(refused);
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeOnTheScreen());
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  expect(await screen.findByRole("button", { name: /^Report/ })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Change role" })).not.toBeOnTheScreen();

  // A reload that gets no answer doesn't bring them back.
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await act(async () => {
    await clients.at(-1)!.refetchQueries({ type: "active" });
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(screen.queryByRole("button", { name: "Change role" })).not.toBeOnTheScreen();
});

test.each([
  { done: "blocking", says: "Grace Hopper is blocked", blocked: false, action: /^Block/, confirms: true },
  { done: "unblocking", says: "Grace Hopper is unblocked", blocked: true, action: /^Unblock/, confirms: false },
  { done: "removing", says: "Grace Hopper is off the event.", blocked: false, action: /^Remove/, confirms: true },
])("$done says so on the screen, with nothing to tap away", async ({ says, blocked, action, confirms }) => {
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, isBlockedByCaller: blocked }] } });
  for (const request of [mockBlock, mockUnblock, mockRemove]) request.mockReset().mockResolvedValue({ data: {} });
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: action }));
  if (confirms) await user.press(screen.getAllByRole("button", { name: action }).at(-1)!);

  expect(await screen.findByText(says)).toBeOnTheScreen();
  expect(Alert.alert).not.toHaveBeenCalled();
});

test("removing someone after the list failed to reload asks about their photos without a number", async () => {
  mockGetParticipants
    .mockResolvedValueOnce({ data: { data: [organizer, { ...grace, photoCount: 0 }] } })
    .mockRejectedValue(createConnectionError(new Error("offline")));
  mockRemove.mockReset().mockResolvedValue({});
  await renderScreen();
  await screen.findByRole("button", { name: /Grace Hopper/ });
  await act(() => clients.at(-1)!.invalidateQueries({ queryKey: eventsKeys.participants("event-1") }));
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: /^Remove/ }));

  expect(await screen.findByRole("header", { name: "What about their photos?" })).toBeOnTheScreen();
  await user.press(screen.getByRole("radio", { name: /Delete them too/ }));
  await user.press(screen.getByRole("button", { name: "Remove Grace" }));
  await waitFor(() =>
    expect(mockRemove).toHaveBeenCalledWith(expect.objectContaining({ query: { photos: "DELETE" } })),
  );
});

test("places the notice above the bottom safe area inset", async () => {
  mockSafeAreaInsets.mockReturnValue({ top: 0, bottom: 48, left: 0, right: 0 });
  mockBlock.mockReset().mockResolvedValue({ data: {} });
  await renderScreen();
  const user = userEvent.setup();
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  await user.press(await screen.findByRole("button", { name: /^Block/ }));
  await user.press(screen.getAllByRole("button", { name: /^Block/ }).at(-1)!);

  const noticeText = await screen.findByText("Grace Hopper is blocked");
  expect(noticeText.parent?.parent).toHaveStyle({ bottom: 48 + 24 });
});

test("an organizer can Invite while the gallery is open", async () => {
  await renderScreen();
  expect(await screen.findByRole("button", { name: "Invite" })).toBeOnTheScreen();
});

test.each([
  ["a full event tells an organizer no one new can join", { accessLevel: "ORGANIZER" as const }, 30, true],
  ["a guest isn't told", { accessLevel: "PARTICIPANT" as const }, 30, false],
  ["with a place left it says nothing", { accessLevel: "ORGANIZER" as const }, 29, false],
  ["on hold, making room would not help", { status: "UNDER_REVIEW" as const }, 30, false],
])("%s", async (_, overrides, members, told) => {
  const limits = { members: 30, storageBytes: "3221225472" };
  const event = buildEvent({ galleryState: "OPEN", limits, usage: { members, storageBytes: "0" }, ...overrides });
  mockFindOne.mockResolvedValue({ data: { data: event } });
  await renderScreen();

  expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
  const line = screen.queryByText("The event is full. No one new can join until someone leaves or is removed.");
  if (told) expect(line).toBeOnTheScreen();
  else expect(line).toBeNull();
});

test.each<[string, Parameters<typeof buildEvent>[0]]>([
  ["a closed gallery", { galleryState: "CLOSED" }],
  ["an event an organizer ended", { deactivatedAt: "2026-10-01T12:00:00.000Z" }],
])("%s hides Invite on People", async (_, overrides) => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent(overrides) } });
  await renderScreen();
  expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
});

test("People that fail to load say so in place and retry", async () => {
  mockFindOne.mockRejectedValue(createApiError("Server error", { status: 500 }));
  await renderScreen();

  expect(await screen.findByRole("header", { name: "Couldn’t open People" })).toBeOnTheScreen();
  expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockBack).not.toHaveBeenCalled();

  mockFindOne.mockResolvedValue({ data: { data: buildEvent() } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
  expect(screen.queryByTestId("screen-state-error")).not.toBeOnTheScreen();
});

test("People that can't reach Everglow say so, and Back leaves", async () => {
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await renderScreen();

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("there is a way back while people load", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  mockFindOne.mockReturnValue(new Promise(() => {}));
  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  await render(
    <QueryClientProvider client={client}>
      <EventPeopleScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByTestId("screen-state-loading")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

describe("two taps that land together ask the API once", () => {
  const pending = new Promise(() => {});
  const openPerson = async () => {
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
    return user;
  };
  const sentOnce = async (request: jest.Mock, button: ReturnType<typeof screen.getByRole>) => {
    request.mockReset().mockReturnValue(pending);
    await pressTwice(button);
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(request).toHaveBeenCalledTimes(1);
  };

  test("saving a role", async () => {
    const user = await openPerson();
    await user.press(await screen.findByRole("button", { name: "Change role" }));
    await user.press(await screen.findByRole("radio", { name: /^Viewer/ }));
    await sentOnce(mockUpdateAccess, screen.getByRole("button", { name: "Save" }));
  });

  test("removing someone", async () => {
    const user = await openPerson();
    await user.press(await screen.findByRole("button", { name: /^Remove/ }));
    await sentOnce(mockRemove, screen.getAllByRole("button", { name: /^Remove/ }).at(-1)!);
  });

  test("blocking someone", async () => {
    const user = await openPerson();
    await user.press(await screen.findByRole("button", { name: /^Block/ }));
    await sentOnce(mockBlock, screen.getAllByRole("button", { name: /^Block/ }).at(-1)!);
  });

  test("unblocking someone", async () => {
    mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, isBlockedByCaller: true }] } });
    await openPerson();
    await sentOnce(mockUnblock, await screen.findByRole("button", { name: /^Unblock/ }));
  });

  test("unblocking closes the action sheet right away", async () => {
    let finish: () => void = () => undefined;
    mockGetParticipants.mockResolvedValue({ data: { data: [organizer, { ...grace, isBlockedByCaller: true }] } });
    mockUnblock.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: undefined });
        }),
    );
    const user = await openPerson();
    await user.press(await screen.findByRole("button", { name: /^Unblock/ }));

    await waitFor(() => expect(screen.queryByTestId("person-menu")).not.toBeOnTheScreen());
    finish();
    expect(await screen.findByText("Grace Hopper is unblocked")).toBeOnTheScreen();
  });
});

test("a second person can be unblocked while the first is still being unblocked", async () => {
  const alan = buildParticipant({ userId: "user-3", name: "Alan Turing", username: "alan", accessLevel: "VIEWER" });
  const blocked = [grace, alan].map((person) => ({ ...person, isBlockedByCaller: true }));
  mockGetParticipants.mockResolvedValue({ data: { data: [organizer, ...blocked] } });
  const answers = { "user-2": deferred<object>(), "user-3": deferred<object>() };
  mockUnblock
    .mockReset()
    .mockImplementation(({ path }: { path: { userId: keyof typeof answers } }) => answers[path.userId].promise);
  await renderScreen();
  const user = userEvent.setup();
  const unblock = async (name: RegExp) => {
    await user.press(await screen.findByRole("button", { name }));
    await user.press(await screen.findByRole("button", { name: /^Unblock/ }));
    await waitFor(() => expect(screen.queryByTestId("person-menu")).not.toBeOnTheScreen());
  };

  await unblock(/Grace Hopper/);
  await unblock(/Alan Turing/);
  // Grace once more, before the answer: her request is already on its way.
  await unblock(/Grace Hopper/);
  expect(mockUnblock.mock.calls.map(([{ path }]) => path.userId)).toEqual(["user-2", "user-3"]);

  // Each answer is told, also the first one, which another request came after.
  answers["user-2"].reject(createConnectionError(new Error("Network request failed")));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  answers["user-3"].resolve({});
  expect(await screen.findByText("Alan Turing is unblocked")).toBeOnTheScreen();

  // Grace's failed, so she can be tried again.
  mockUnblock.mockResolvedValue({});
  await unblock(/Grace Hopper/);
  expect(await screen.findByText("Grace Hopper is unblocked")).toBeOnTheScreen();
});

test("an event they're not in any more says so, without a Try again that can't help", async () => {
  mockFindOne.mockRejectedValue(createApiError("Forbidden", { status: 403 }));
  await renderScreen();

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Back to your events" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});

describe("letting removed people back in", () => {
  const luca = { userId: "gone-1", name: "Luca Moretti", username: "luca.moretti" };
  const priya = { userId: "gone-2", name: "Priya Nair", username: "priyanair" };
  const removed = (...items: (typeof luca)[]) => ({ data: { data: { items } } });
  const button = (person: typeof luca) => ({ name: `Let ${person.name} back in` });
  const noAnswer = () => toApiError({ request: {} });

  /** The API as it is: letting someone back in takes them off the list. */
  const answerWith = (...people: (typeof luca)[]) => {
    let left = people;
    mockListRemoved.mockImplementation(async () => removed(...left));
    const lift = (userId: string) => {
      left = left.filter((person) => person.userId !== userId);
    };
    mockLetBackIn.mockImplementation(async ({ path }: { path: { userId: string } }) => {
      lift(path.userId);
      return {};
    });
    return { lift };
  };

  test("an organizer lets someone back in, and is told to send an invite", async () => {
    answerWith(luca, priya);
    await renderScreen();
    const section = within(await screen.findByTestId("removed-people"));
    expect(section.getByRole("header", { name: "Removed" })).toBeOnTheScreen();
    expect(section.getByText("Let someone back in, then send them an invite.")).toBeOnTheScreen();
    expect(section.getByText("@luca.moretti")).toBeOnTheScreen();

    await userEvent.setup().press(screen.getByRole("button", button(luca)));

    expect(await screen.findByText("Luca can join again. Send them an invite.")).toBeOnTheScreen();
    expect(mockLetBackIn).toHaveBeenCalledWith(
      expect.objectContaining({ path: { eventId: "event-1", userId: "gone-1" } }),
    );
    expect(screen.queryByText("Luca Moretti")).not.toBeOnTheScreen();
    expect(screen.getByText("Priya Nair")).toBeOnTheScreen();
  });

  test("the section goes with the last person", async () => {
    answerWith(luca);
    await renderScreen();
    await userEvent.setup().press(await screen.findByRole("button", button(luca)));

    expect(await screen.findByText("Luca can join again. Send them an invite.")).toBeOnTheScreen();
    expect(screen.queryByTestId("removed-people")).not.toBeOnTheScreen();
  });

  test("an upcoming event can be joined too, so it has the section", async () => {
    mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "UPCOMING" }) } });
    answerWith(luca);
    await renderScreen();
    expect(await screen.findByRole("button", button(luca))).toBeOnTheScreen();
  });

  test.each([
    ["a participant", { accessLevel: "PARTICIPANT" }],
    ["a viewer", { accessLevel: "VIEWER" }],
    ["the organizer of a closed event", { galleryState: "CLOSED" }],
    ["the organizer of an event on hold", { status: "SUSPENDED" }],
    ["the organizer of an event under review", { status: "UNDER_REVIEW" }],
  ] as const)("%s sees no section, and the list isn't asked for", async (_, event) => {
    mockFindOne.mockResolvedValue({ data: { data: buildEvent(event) } });
    answerWith(luca);
    await renderScreen();

    expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText("Removed")).not.toBeOnTheScreen();
    expect(mockListRemoved).not.toHaveBeenCalled();
    expect(mockBlocks).not.toHaveBeenCalled();
  });

  test("with nobody removed there is no section", async () => {
    await renderScreen();
    await waitFor(() => expect(mockListRemoved).toHaveBeenCalled());
    expect(await screen.findByText("Grace Hopper")).toBeOnTheScreen();
    expect(screen.queryByText("Removed")).not.toBeOnTheScreen();
  });

  test("someone you remove moves to the section", async () => {
    mockRemove.mockReset().mockResolvedValue({ data: {} });
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
    await user.press(await screen.findByRole("button", { name: /^Remove/ }));
    mockGetParticipants.mockResolvedValue({ data: { data: [organizer] } });
    mockListRemoved.mockResolvedValue(removed({ userId: "user-2", name: "Grace Hopper", username: "grace" }));
    await user.press(screen.getAllByRole("button", { name: /^Remove/ }).at(-1)!);

    expect(await screen.findByRole("button", { name: "Let Grace Hopper back in" })).toBeOnTheScreen();
  });

  test("in a full event it says there has to be room", async () => {
    const limits = { members: 2, storageBytes: "3221225472" };
    const event = buildEvent({ galleryState: "OPEN", limits, usage: { members: 2, storageBytes: "0" } });
    mockFindOne.mockResolvedValue({ data: { data: event } });
    answerWith(luca);
    await renderScreen();
    await userEvent.setup().press(await screen.findByRole("button", button(luca)));
    expect(await screen.findByText("Luca can join again once there’s room.")).toBeOnTheScreen();
  });

  test("someone you also blocked has to be unblocked first", async () => {
    mockBlocks.mockResolvedValue({ data: { data: { items: [luca] } } });
    answerWith(luca);
    await renderScreen();
    const letBackIn = await screen.findByRole("button", button(luca));
    await waitFor(() => expect(mockBlocks).toHaveBeenCalled());
    await userEvent.setup().press(letBackIn);
    expect(await screen.findByText("Luca can join again once you unblock them.")).toBeOnTheScreen();
  });

  test("two people one after the other: both go out, and each has their own progress and failure", async () => {
    const { lift } = answerWith(luca, priya);
    const answers = { "gone-1": deferred<object>(), "gone-2": deferred<object>() };
    mockLetBackIn.mockImplementation(
      ({ path }: { path: { userId: keyof typeof answers } }) => answers[path.userId].promise,
    );
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", button(luca)));
    expect(screen.getByRole("button", button(luca))).toBeBusy();
    expect(screen.getByRole("button", button(priya))).not.toBeBusy();
    await user.press(screen.getByRole("button", button(priya)));
    expect(mockLetBackIn.mock.calls.map(([{ path }]) => path.userId)).toEqual(["gone-1", "gone-2"]);

    // The first answer is told too, although another request came after it.
    await act(async () => answers["gone-1"].reject(createApiError("Server error", { status: 500 })));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t let Luca back in. Try again.");
    expect(screen.getByRole("button", button(luca))).toBeEnabled();
    expect(screen.getByRole("button", button(priya))).toBeBusy();

    lift("gone-2");
    await act(async () => answers["gone-2"].resolve({}));
    expect(await screen.findByText("Priya can join again. Send them an invite.")).toBeOnTheScreen();
    expect(screen.queryByText("Priya Nair")).not.toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t let Luca back in. Try again.");
  });

  test("a failure goes away with the next try", async () => {
    answerWith(luca);
    mockLetBackIn.mockRejectedValueOnce(createApiError("Server error", { status: 500 }));
    await renderScreen();
    const user = userEvent.setup();
    await user.press(await screen.findByRole("button", button(luca)));
    expect(await screen.findByRole("alert")).toBeOnTheScreen();
    expect(Alert.alert).not.toHaveBeenCalled();

    await user.press(screen.getByRole("button", button(luca)));
    expect(await screen.findByText("Luca can join again. Send them an invite.")).toBeOnTheScreen();
    expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
  });

  test("too many at once says how long to wait", async () => {
    answerWith(luca);
    mockLetBackIn.mockRejectedValue(
      createApiError("Too many requests", { status: 429, code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 40 }),
    );
    await renderScreen();
    await userEvent.setup().press(await screen.findByRole("button", button(luca)));
    expect(await screen.findByRole("alert")).toHaveTextContent("That was a lot at once. Try again in 40 seconds.");
  });

  test("without an answer the list is loaded again: gone from it, it worked", async () => {
    const { lift } = answerWith(luca, priya);
    mockLetBackIn.mockImplementation(async () => {
      lift("gone-1");
      throw noAnswer();
    });
    await renderScreen();
    await userEvent.setup().press(await screen.findByRole("button", button(luca)));

    expect(await screen.findByText("Luca can join again. Send them an invite.")).toBeOnTheScreen();
    expect(screen.queryByText("Luca Moretti")).not.toBeOnTheScreen();
    expect(screen.queryByRole("alert")).not.toBeOnTheScreen();
  });

  test.each([
    ["still on it", () => mockListRemoved.mockResolvedValue(removed(luca))],
    ["it doesn't load either", () => mockListRemoved.mockRejectedValue(noAnswer())],
  ])("without an answer the list is loaded again: %s, it failed", async (_, listAnswers) => {
    answerWith(luca);
    await renderScreen();
    const letBackIn = await screen.findByRole("button", button(luca));
    mockLetBackIn.mockRejectedValue(noAnswer());
    listAnswers();
    await userEvent.setup().press(letBackIn);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t let Luca back in. Try again.");
    expect(mockListRemoved).toHaveBeenCalledTimes(2);
  });

  test("two taps that land together ask the API once", async () => {
    answerWith(luca);
    mockLetBackIn.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    await pressTwice(await screen.findByRole("button", button(luca)));
    await waitFor(() => expect(mockLetBackIn).toHaveBeenCalled());
    expect(mockLetBackIn).toHaveBeenCalledTimes(1);
  });

  test("the end of a double tap doesn't let in the person who moves up", async () => {
    // The clock stands still, so both taps are one double tap on a slow machine too.
    let now = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => now);
    answerWith(luca, priya);
    await renderScreen();
    await fireEvent.press(await screen.findByRole("button", button(luca)));
    await waitFor(() => expect(screen.queryByText("Luca Moretti")).not.toBeOnTheScreen());
    await fireEvent.press(screen.getByRole("button", button(priya)));
    expect(mockLetBackIn).toHaveBeenCalledTimes(1);

    // A tap that is meant for them works.
    now += 600;
    await fireEvent.press(screen.getByRole("button", button(priya)));
    expect(mockLetBackIn).toHaveBeenCalledTimes(2);
  });

  test("refused because you're no longer an organizer, the section goes", async () => {
    answerWith(luca);
    await renderScreen();
    const letBackIn = await screen.findByRole("button", button(luca));
    mockLetBackIn.mockRejectedValue(createApiError("Only organizers can do that.", { status: 403 }));
    mockFindOne.mockResolvedValue({ data: { data: buildEvent({ accessLevel: "PARTICIPANT" }) } });
    await userEvent.setup().press(letBackIn);
    await waitFor(() => expect(screen.queryByTestId("removed-people")).not.toBeOnTheScreen());
  });

  describe("after leaving People before the answers", () => {
    const leaveWhileSending = async (error: Error) => {
      answerWith(luca, priya);
      const answers = [deferred<object>(), deferred<object>()];
      for (const { promise } of answers) mockLetBackIn.mockReturnValueOnce(promise);
      const { unmount } = await renderScreen();
      const user = userEvent.setup();
      await user.press(await screen.findByRole("button", button(luca)));
      await user.press(screen.getByRole("button", button(priya)));
      await unmount();
      return async () => {
        for (const { reject } of answers) await act(async () => reject(error));
      };
    };
    const broken = createApiError("Server error", { status: 500 });

    test("one message is enough when both fail", async () => {
      const fail = await leaveWhileSending(broken);
      await fail();
      expect(jest.mocked(Alert.alert).mock.calls).toEqual([["Couldn’t let Luca back in", "Try again."]]);
    });

    test("nothing is said once they have signed out", async () => {
      const fail = await leaveWhileSending(broken);
      runAccountCleared("signedOut");
      await fail();
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    test("nothing is said when it isn't theirs to do any more", async () => {
      const fail = await leaveWhileSending(createApiError("Only organizers can do that.", { status: 403 }));
      await fail();
      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });
});
