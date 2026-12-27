import { mockSafeAreaInsets } from "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import EventPeopleScreen from "./event-people-screen";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
import { pressTwice } from "@/testing/press-twice";
import { createApiError, createConnectionError } from "@/lib/api/errors";

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockUpdateAccess = jest.fn();
const mockRemove = jest.fn();
const mockBlock = jest.fn();
const mockUnblock = jest.fn();
const mockBack = jest.fn();

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerUpdateParticipantAccess: (...args: unknown[]) => mockUpdateAccess(...args),
  eventsControllerRemoveParticipant: (...args: unknown[]) => mockRemove(...args),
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
  await render(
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
      "They aren’t told. In an event one of you organizes, the organizer still sees the other’s photos.",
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

  const refused = createApiError("You are not on this event.", { status: 403 });
  mockUpdateAccess.mockRejectedValue(refused);
  mockFindOne.mockRejectedValue(refused);
  mockGetParticipants.mockRejectedValue(refused);
  await user.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeOnTheScreen());
  await user.press(await screen.findByRole("button", { name: /Grace Hopper/ }));
  expect(await screen.findByRole("button", { name: /^Report/ })).toBeOnTheScreen();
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

test("a closed gallery hides Invite on People", async () => {
  mockFindOne.mockResolvedValue({ data: { data: buildEvent({ galleryState: "CLOSED" }) } });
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

test("People offline say you're offline, and Back leaves", async () => {
  mockFindOne.mockRejectedValue(createConnectionError(new Error("Network request failed")));
  await renderScreen();

  expect(await screen.findByRole("header", { name: "You’re offline" })).toBeOnTheScreen();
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
