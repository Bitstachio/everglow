import { pinDate } from "@/testing/pin-date";
import "../testing/native-mocks";
// eslint-disable-next-line no-restricted-imports
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
import { act, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// The share sheet, clipboard and alerts are the native boundary.
// eslint-disable-next-line no-restricted-imports
import { Alert, Share } from "react-native";
import InviteScreen from "./invite-screen";
// Home's list is seeded under the key it is kept, as an offline launch would.
// eslint-disable-next-line no-restricted-imports
import { eventsKeys } from "../api/keys";
import { buildEvent, buildParticipant, deferred } from "../testing/fixtures";
import { createApiError, createConnectionError, createSignInCheckError, toApiError } from "@/lib/api/errors";

// The pencil note's arrow renders already drawn, so no animation runs outside act().
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const mockFindOne = jest.fn();
const mockGetParticipants = jest.fn();
const mockRegenerate = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = { id: "event-1" };

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerFindOne: (...args: unknown[]) => mockFindOne(...args),
  eventsControllerGetParticipants: (...args: unknown[]) => mockGetParticipants(...args),
  eventsControllerRegenerateInvite: (...args: unknown[]) => mockRegenerate(...args),
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1", details: { name: "Ada Lovelace" } } }),
}));
jest.mock("expo-router", () => ({
  router: { dismissTo: jest.fn() },
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
}));

// Asked about notifications only while the system hasn't asked; most tests here are past that.
const mockReadPushPermission = jest.fn();
jest.mock("@/features/notifications/lib/push", () => ({
  readPushPermission: (...args: unknown[]) => mockReadPushPermission(...args),
}));

/** The app's documents, where "Not now" is kept. Each test starts without any. */
const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => ({
  Paths: { document: "file://documents" },
  File: jest.fn((directory: string, name: string) => {
    const uri = `${directory}/${name}`;
    return {
      exists: mockFiles.has(uri),
      textSync: () => mockFiles.get(uri),
      write: (text: string) => mockFiles.set(uri, text),
    };
  }),
}));

const nadia = buildEvent({
  title: "Nadia turns 30",
  date: "2026-11-07",
  galleryClosesAt: "2026-11-14T19:00:00.000Z",
  usage: { members: 18, storageBytes: "0" },
});

const renderScreen = async (event = nadia, participants = [buildParticipant()]) => {
  mockFindOne.mockResolvedValue({ data: { data: event } });
  mockGetParticipants.mockResolvedValue({ data: { data: participants } });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0, networkMode: "always" },
    },
  });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <InviteScreen />
    </QueryClientProvider>,
  );
  return client;
};

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const share = jest.spyOn(Share, "share");

pinDate("2026-12-15T12:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.clear();
  share.mockResolvedValue({ action: Share.sharedAction });
  mockReadPushPermission.mockResolvedValue("denied");
});

test("05.1 shows the participant envelope with its code", async () => {
  await renderScreen();

  expect(await screen.findByLabelText("Participant invite for Nadia turns 30")).toBeOnTheScreen();
  expect(screen.getByRole("header", { name: "Invite" })).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: "Participant", checked: true })).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByText("Sat, 7 Nov")).toBeOnTheScreen();
  expect(screen.getByText("Sat, 14 Nov")).toBeOnTheScreen();
  expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
});

test("05.2 switches to the viewer envelope", async () => {
  await renderScreen();
  await screen.findByLabelText("Participant invite for Nadia turns 30");

  // The boxes on the invite are the switch.
  await userEvent.setup().press(screen.getByRole("radio", { name: "Viewer" }));

  expect(screen.getByLabelText("Viewer invite for Nadia turns 30")).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: "Viewer", checked: true })).toBeOnTheScreen();
  expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend-viewer")).toBeOnTheScreen();
});

test("Share stays under the page, and Reset scrolls with it, under the code", async () => {
  await renderScreen();

  const invite = within(await screen.findByTestId("invite-scroll"));
  expect(invite.getByRole("button", { name: "Reset an invite" })).toBeOnTheScreen();
  expect(invite.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();

  const labels = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel);
  expect(labels).toEqual(["Close the invite", "Reset an invite", "Share link"]);
});

test("a full event's invite says no one new can join, and can still be shared", async () => {
  const full = "The event is full, with 30 people. No one new can join until someone leaves or is removed.";
  const limits = { members: 30, storageBytes: "3221225472" };
  await renderScreen({ ...nadia, limits, usage: { members: 30, storageBytes: "0" } });

  expect(await screen.findByText(full)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Share link" })).toBeEnabled();
  expect(screen.getByLabelText(/QR code/)).toBeOnTheScreen();

  await screen.unmount();
  await renderScreen({ ...nadia, limits, usage: { members: 29, storageBytes: "0" } });
  expect(await screen.findByRole("button", { name: "Share link" })).toBeOnTheScreen();
  expect(screen.queryByText(/The event is full/)).toBeNull();
});

test("shows a blank envelope while the roll loads", async () => {
  mockFindOne.mockReturnValue(new Promise(() => {}));
  mockGetParticipants.mockReturnValue(new Promise(() => {}));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <InviteScreen />
    </QueryClientProvider>,
  );

  expect(screen.getByTestId("invite-loading")).toBeOnTheScreen();
});

test("says when the invite couldn't load, and tries again", async () => {
  mockFindOne.mockRejectedValueOnce(new Error("Offline"));
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <InviteScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "Couldn’t load the invite" })).toBeOnTheScreen();
  expect(screen.getByText("Didn’t load")).toBeOnTheScreen();
  mockFindOne.mockResolvedValue({ data: { data: nadia } });
  await userEvent.setup().press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByLabelText("Participant invite for Nadia turns 30")).toBeOnTheScreen();
});

test("an invite that can't reach Everglow says so, and Back closes it", async () => {
  mockFindOne.mockRejectedValueOnce(createConnectionError(new Error("Network request failed")));
  mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <InviteScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t reach Everglow. Try again in a moment.");
  await userEvent.setup().press(screen.getByRole("button", { name: "Back" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });

describe("an event Home has listed, opened after a cold start with no network", () => {
  const LATER = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const listed = { ...nadia, galleryClosesAt: LATER };

  const open = (client: QueryClient) =>
    renderWithI18n(
      <QueryClientProvider client={client}>
        <InviteScreen />
      </QueryClientProvider>,
    );
  /** Home's list is on the phone; the event's own request can't get through. */
  const renderListed = async (event = listed) => {
    const client = newClient();
    client.setQueryData(eventsKeys.list("user-1"), [event], { updatedAt: Date.now() - 24 * 60 * 60 * 1000 });
    await open(client);
    return client;
  };
  /** The app is closed and opened again with no network: only Home's list is still on the phone. */
  const reopenOffline = async (client: QueryClient) => {
    await screen.unmount();
    await act(async () => onlineManager.setOnline(false));
    const reopened = newClient();
    reopened.setQueryData(eventsKeys.list("user-1"), client.getQueryData(eventsKeys.list("user-1")));
    await open(reopened);
  };

  beforeEach(() => onlineManager.setOnline(false));
  afterEach(() => act(async () => onlineManager.setOnline(true)));

  test("shows the code, so people can still scan it", async () => {
    await renderListed();

    expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Share link" })).toBeEnabled();
    expect(screen.queryByText("You’re offline")).not.toBeOnTheScreen();
  });

  test("shows no code once the closing time has passed", async () => {
    await renderListed({ ...listed, galleryClosesAt: new Date(Date.now() - 60_000).toISOString() });

    expect(screen.getByLabelText("Participant invite for Nadia turns 30")).toBeOnTheScreen();
    expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();
  });

  test("shows no code while the event is under review", async () => {
    await renderListed({ ...listed, status: "UNDER_REVIEW" });

    expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
  });

  test("takes the code away when the server says they're not in the event any more", async () => {
    onlineManager.setOnline(true);
    mockFindOne.mockRejectedValue(createApiError("Not found", { status: 404, code: "NOT_FOUND" }));
    await renderListed();

    await waitFor(() => expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen());
  });

  describe.each([
    ["only Home has loaded it", false],
    ["it had loaded before", true],
  ])("refused, when %s", (_when, loadedBefore) => {
    test.each([
      [403, "FORBIDDEN"],
      [404, "NOT_FOUND"],
    ])(
      "after a %i the code stays away: while it asks again, with no answer, and reopened offline",
      async (status, code) => {
        onlineManager.setOnline(true);
        if (loadedBefore) mockFindOne.mockResolvedValueOnce({ data: { data: listed } });
        mockFindOne.mockRejectedValue(createApiError("Refused", { status, code }));
        const client = await renderListed();
        const askAgain = () =>
          act(async () => {
            void client.refetchQueries({ queryKey: eventsKeys.detail("event-1") });
            await new Promise((told) => setTimeout(told, 20));
          });
        if (loadedBefore) await askAgain();
        await waitFor(() => expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen());

        const answer = deferred<unknown>();
        mockFindOne.mockReturnValue(answer.promise);
        await askAgain();
        expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
        await act(async () => answer.reject(createConnectionError(new Error("Network request failed"))));
        expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();

        await reopenOffline(client);
        expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
      },
    );
  });

  test("after a reset the new code shows, also reopened offline before Home has loaded again", async () => {
    onlineManager.setOnline(true);
    mockFindOne.mockResolvedValue({ data: { data: listed } });
    mockGetParticipants.mockResolvedValue({ data: { data: [buildParticipant()] } });
    const invites = listed.invites.map((invite) => ({ ...invite, invitationUrl: `${invite.invitationUrl}-new` }));
    mockRegenerate.mockResolvedValue({ data: { data: { ...listed, invites } } });
    const client = await renderListed();
    await userEvent.setup().press(await screen.findByRole("button", { name: "Reset an invite" }));
    await userEvent.setup().press(screen.getAllByRole("button", { name: /^Reset/ }).at(-1)!);
    expect(await screen.findByLabelText("QR code: https://everglow.social/join/weekend-new")).toBeOnTheScreen();

    await reopenOffline(client);
    expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend-new")).toBeOnTheScreen();
  });

  test("shows the new code when the invite was reset on another phone", async () => {
    onlineManager.setOnline(true);
    const invites = listed.invites.map((invite) => ({ ...invite, invitationUrl: `${invite.invitationUrl}-new` }));
    mockFindOne.mockResolvedValue({ data: { data: { ...listed, invites } } });
    await renderListed();

    expect(await screen.findByLabelText("QR code: https://everglow.social/join/weekend-new")).toBeOnTheScreen();
  });
});

test("a non-organizer is sent back to the roll", async () => {
  await renderScreen(buildEvent({ invites: [], accessLevel: "VIEWER" }));

  await screen.findByTestId("invite-loading");
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/events/event-1"));
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
});

test("shows the invite on the event alone, without loading its people", async () => {
  await renderScreen();
  expect(await screen.findByLabelText("Participant invite for Nadia turns 30")).toBeOnTheScreen();
  expect(mockGetParticipants).not.toHaveBeenCalled();
});

test("closing goes back", async () => {
  await renderScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: "Close the invite" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("straight after creating an event, closing goes on to the event, with no Ready stamp", async () => {
  mockParams = { id: "event-1", ready: "1" };
  try {
    await renderScreen();

    await userEvent.setup().press(await screen.findByRole("button", { name: "Close the invite" }));
    expect(screen.queryByText("Ready", { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(mockReplace).toHaveBeenCalledWith("/events/event-1");
    expect(mockBack).not.toHaveBeenCalled();
  } finally {
    mockParams = { id: "event-1" };
  }
});

test("straight after creating an event, offers to say when it needs its host, and Not now leaves the invite", async () => {
  mockReadPushPermission.mockResolvedValue("undetermined");
  mockParams = { id: "event-1", ready: "1" };
  try {
    await renderScreen();

    expect(await screen.findByText("Want to know when your event needs you?")).toBeOnTheScreen();
    await userEvent.setup().press(screen.getByRole("button", { name: "Not now" }));

    await waitFor(() => expect(screen.queryByText("Want to know when your event needs you?")).toBeNull());
    expect(screen.getByRole("button", { name: "Share link" })).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  } finally {
    mockParams = { id: "event-1" };
  }
});

test("opened from the event later, the invite asks nothing", async () => {
  mockReadPushPermission.mockResolvedValue("undetermined");
  await renderScreen();

  expect(await screen.findByRole("button", { name: "Share link" })).toBeOnTheScreen();
  expect(mockReadPushPermission).not.toHaveBeenCalled();
});

test("05.3 shares the link of the envelope on the table", async () => {
  await renderScreen();
  await screen.findByLabelText("Participant invite for Nadia turns 30");
  const user = userEvent.setup();

  await user.press(screen.getByRole("radio", { name: "Viewer" }));
  await user.press(screen.getByRole("button", { name: "Share link" }));

  expect(share).toHaveBeenCalledWith({
    message: "Nadia turns 30 · join the event\nhttps://everglow.social/join/weekend-viewer",
  });
});

test("05.5 resets the envelope after the slip, and the new code replaces the old", async () => {
  const fresh = "https://everglow.social/join/fresh";
  mockRegenerate.mockResolvedValue({
    data: {
      data: {
        ...nadia,
        invitationUrl: fresh,
        invites: [{ ...nadia.invites[0], invitationUrl: fresh }, nadia.invites[1]],
      },
    },
  });
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Reset an invite" }));
  expect(screen.getByRole("header", { name: "Reset which invite?" })).toBeOnTheScreen();
  expect(
    screen.getByText(
      "Its QR and link stop working at once and you get new ones. The other invite keeps working, and the 18 people already in stay.",
    ),
  ).toBeOnTheScreen();

  expect(
    screen.getByRole("radio", { name: "Participant. For people who add photos", checked: true }),
  ).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Reset it" }));

  expect(mockRegenerate).toHaveBeenCalledWith({
    path: { eventId: "event-1", accessLevel: "PARTICIPANT" },
    throwOnError: true,
  });
  expect(await screen.findByLabelText(`QR code: ${fresh}`)).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByRole("header", { name: "Reset which invite?" })).not.toBeOnTheScreen());
});

test("05.5 the slip can reset the other envelope, which then shows its new code", async () => {
  const fresh = "https://everglow.social/join/fresh-viewer";
  mockRegenerate.mockResolvedValue({
    data: { data: { ...nadia, invites: [nadia.invites[0], { ...nadia.invites[1], invitationUrl: fresh }] } },
  });
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Reset an invite" }));
  await user.press(screen.getByRole("radio", { name: "Viewer. For people who only look" }));
  await user.press(screen.getByRole("button", { name: "Reset it" }));

  expect(mockRegenerate).toHaveBeenCalledWith({
    path: { eventId: "event-1", accessLevel: "VIEWER" },
    throwOnError: true,
  });
  expect(await screen.findByLabelText("Viewer invite for Nadia turns 30")).toBeOnTheScreen();
  expect(await screen.findByLabelText(`QR code: ${fresh}`)).toBeOnTheScreen();
});

test("keeping the envelope leaves the link as it was", async () => {
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Reset an invite" }));
  await user.press(screen.getByRole("button", { name: "Keep it" }));

  expect(mockRegenerate).not.toHaveBeenCalled();
  expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
});

test("a reset that fails says so and keeps the old code", async () => {
  mockRegenerate.mockRejectedValue(new Error("Too many requests"));
  await renderScreen();
  const user = userEvent.setup();

  await user.press(await screen.findByRole("button", { name: "Reset an invite" }));
  await user.press(screen.getByRole("button", { name: "Reset it" }));

  await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t reset the invite", expect.any(String)));
  expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
});

describe("a reset without an answer", () => {
  // Open whatever the day: without an answer the phone's clock tells whether it has closed.
  const open = { ...nadia, galleryClosesAt: null };
  const rotated = {
    ...open,
    invites: open.invites.map((invite) => ({ ...invite, invitationUrl: `${invite.invitationUrl}-new` })),
  };
  const resetWithoutAnswer = async () => {
    const client = await renderScreen(open);
    await screen.findByLabelText("QR code: https://everglow.social/join/weekend");
    // From here on the network is silent.
    mockRegenerate.mockRejectedValue(toApiError({ request: {} }));
    mockFindOne.mockRejectedValue(toApiError({ request: {} }));
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Reset an invite" }));
    await user.press(screen.getByRole("button", { name: "Reset it" }));
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith("We couldn’t confirm the invite was reset", expect.any(String)),
    );
    return { client, user };
  };

  test("holds the code back until the event answers, and then shows the new one", async () => {
    const { user } = await resetWithoutAnswer();

    expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();
    expect(screen.getByText("We can’t show this invite’s code yet. Check your connection.")).toBeOnTheScreen();
    // The other invite wasn't touched.
    await user.press(screen.getByRole("radio", { name: "Viewer" }));
    expect(screen.getByLabelText(/QR code/)).toBeOnTheScreen();
    await user.press(screen.getByRole("radio", { name: "Participant" }));

    mockFindOne.mockResolvedValue({ data: { data: rotated } });
    await user.press(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("QR code: https://everglow.social/join/weekend-new")).toBeOnTheScreen();
    expect(screen.queryByText(/wasn’t reset/)).not.toBeOnTheScreen();
  });

  test("says so when the event answers that it wasn't reset", async () => {
    const { user } = await resetWithoutAnswer();
    mockFindOne.mockResolvedValue({ data: { data: open } });
    await user.press(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
    expect(screen.getByText("The invite wasn’t reset. This is still the old code.")).toBeOnTheScreen();
    await user.press(screen.getByRole("radio", { name: "Viewer" }));
    expect(screen.queryByText(/wasn’t reset/)).not.toBeOnTheScreen();
  });

  test("still holds it back when the invite is closed and opened again", async () => {
    const { client } = await resetWithoutAnswer();
    await screen.unmount();
    await renderWithI18n(
      <QueryClientProvider client={client}>
        <InviteScreen />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/can’t show this invite’s code yet/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
  });

  test("says nothing about a missing code while the reset is on its way", async () => {
    await renderScreen(open);
    await screen.findByLabelText(/QR code/);
    mockRegenerate.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Reset an invite" }));
    await user.press(screen.getByRole("button", { name: "Reset it" }));

    await waitFor(() => expect(mockRegenerate).toHaveBeenCalled());
    const behind = { includeHiddenElements: true };
    expect(screen.queryByLabelText(/QR code/, behind)).not.toBeOnTheScreen();
    expect(screen.queryByText(/can’t show this invite’s code yet/, behind)).not.toBeOnTheScreen();
  });

  test("stays held back while it is on its way, whatever loads meanwhile", async () => {
    const client = await renderScreen(open);
    await screen.findByLabelText(/QR code/);
    const answer = deferred<unknown>();
    mockRegenerate.mockReturnValue(answer.promise);
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Reset an invite" }));
    await user.press(screen.getByRole("button", { name: "Reset it" }));
    await waitFor(() => expect(mockRegenerate).toHaveBeenCalled());

    mockFindOne.mockClear();
    await act(async () => {
      await client.invalidateQueries({ queryKey: eventsKeys.detail("event-1") });
      // The page hears of the answer a moment later.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mockFindOne).toHaveBeenCalled();
    const behind = { includeHiddenElements: true };
    expect(screen.queryByLabelText(/QR code/, behind)).not.toBeOnTheScreen();

    await act(async () => answer.resolve({ data: { data: rotated } }));
    expect(await screen.findByLabelText("QR code: https://everglow.social/join/weekend-new")).toBeOnTheScreen();
  });

  test("that never left the phone says why, and the code stays", async () => {
    await renderScreen(open);
    await screen.findByLabelText(/QR code/);
    mockRegenerate.mockRejectedValue(createSignInCheckError(new Error("busy")));
    const user = userEvent.setup();
    await user.press(screen.getByRole("button", { name: "Reset an invite" }));
    await user.press(screen.getByRole("button", { name: "Reset it" }));

    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        "Couldn’t reset the invite",
        expect.stringMatching(/^Everglow can’t check your sign-in right now/),
      ),
    );
    expect(screen.getByLabelText("QR code: https://everglow.social/join/weekend")).toBeOnTheScreen();
  });
});

test("an event an organizer ended says no one new can join, and until when its photos stay", async () => {
  await renderScreen(
    buildEvent({
      title: "Lake weekend",
      deactivatedAt: "2026-09-20T12:00:00.000Z",
      galleryClosesAt: "2026-09-21T23:59:59.999Z",
      invites: [],
    }),
  );

  expect(await screen.findByText(/An organizer ended/)).toHaveTextContent(
    "An organizer ended this event, so no one new can join. Its photos stay until Mon, 21 Sep.",
  );
  expect(screen.getByText("Ended", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();
});

test("05.6 a closed roll says no one new can join, with nothing to share", async () => {
  await renderScreen(
    buildEvent({
      title: "Lake weekend",
      galleryState: "CLOSED",
      galleryClosesAt: new Date(Date.UTC(2026, 8, 21, 12, 0)).toISOString(),
      usage: { members: 11, storageBytes: "0" },
      invites: [],
    }),
  );

  expect(await screen.findByLabelText("Participant invite for Lake weekend")).toBeOnTheScreen();
  expect(screen.getByText("Closed", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.getByText("No one new", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.getAllByText("Mon, 21 Sep").length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText(/The event closed on/)).toHaveTextContent(
    "The event closed on Mon, 21 Sep and its photos were removed, so no one new can join.",
  );
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
});

test("05.7 a roll under review is on hold", async () => {
  await renderScreen(buildEvent({ title: "Nadia turns 30", status: "UNDER_REVIEW" }));

  expect(await screen.findByText("On hold", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.getByText("In review", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(
    screen.getByText(
      "Everglow is reviewing this event after reports. Until then the invite doesn’t let anyone new in. People already in can still look.",
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /Reset/ })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();
});

test("a suspended roll says so plainly", async () => {
  await renderScreen(buildEvent({ status: "SUSPENDED" }));

  expect(
    await screen.findByText("This event was suspended for breaking our terms, so no one new can join."),
  ).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Share link" })).not.toBeOnTheScreen();
});

test("two quick taps open one share sheet", async () => {
  share.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  await pressTwice(await screen.findByRole("button", { name: "Share link" }));
  expect(share).toHaveBeenCalledTimes(1);
});

test("two quick taps reset an invite once", async () => {
  mockRegenerate.mockReturnValue(new Promise(() => {}));
  await renderScreen();
  await userEvent.setup().press(await screen.findByRole("button", { name: "Reset an invite" }));
  await pressTwice(screen.getAllByRole("button", { name: /^Reset/ }).at(-1)!);
  await waitFor(() => expect(mockRegenerate).toHaveBeenCalled());
  expect(mockRegenerate).toHaveBeenCalledTimes(1);
});

test("an event they're not in any more says so, without a Try again that can't help", async () => {
  mockFindOne.mockRejectedValue(createApiError("Forbidden", { status: 403, code: "FORBIDDEN" }));
  mockGetParticipants.mockRejectedValue(createApiError("Forbidden", { status: 403, code: "FORBIDDEN" }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await renderWithI18n(
    <QueryClientProvider client={client}>
      <InviteScreen />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("header", { name: "You can’t open this event" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Back to your events" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeOnTheScreen();
});

test("the invite of an event ended before it opened has no end date, and speaks of no photos", async () => {
  await renderScreen(
    buildEvent({
      galleryState: "CLOSED",
      galleryOpensAt: "2026-10-10T12:00:00.000Z",
      galleryClosesAt: "2026-09-21T12:00:00.000Z",
      invites: [],
    }),
  );

  expect(await screen.findByText(/The event ended on/)).toHaveTextContent(
    "The event ended on Mon, 21 Sep, before it opened, so no one new can join.",
  );
  // Once, in that line: not as the end on the paper, which would come before its start.
  expect(screen.getAllByText("Mon, 21 Sep")).toHaveLength(1);
});
