import { pinDate } from "@/testing/pin-date";
import "../testing/native-mocks";
import { createApiError, createConnectionError, createSignInCheckError, toApiError } from "@/lib/api/errors";
import { clearPendingInvite, takeLandingRoute, takePendingInvite } from "@/lib/pending-invite";
import { pressTwice } from "@/testing/press-twice";
import { renderWithI18n } from "@/testing/render";
// Integration tests compose the real screen with its data hooks.
// eslint-disable-next-line no-restricted-imports
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, userEvent, waitFor, within } from "@testing-library/react-native";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { AccessibilityInfo, Alert, StatusBar } from "react-native";
import JoinInviteScreen from "./join-invite-screen";
import { buildEvent, buildInvitePreview, deferred } from "../testing/fixtures";
import type { InvitePreviewResponseDto, PublicInviteResponseDto } from "../types";

const mockPreview = jest.fn();
const mockPublicInvite = jest.fn();
const mockJoin = jest.fn();
const mockUnblock = jest.fn();
const mockRouter = { replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) };
let mockToken: string | string[] = "k8Qm2";
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerPreviewInvite: (...args: unknown[]) => mockPreview(...args),
  publicInvitesControllerFindOne: (...args: unknown[]) => mockPublicInvite(...args),
  eventsControllerJoin: (...args: unknown[]) => mockJoin(...args),
  blocksControllerUnblock: (...args: unknown[]) => mockUnblock(...args),
}));
const mockHoldLaunch = jest.fn();
let mockLaunchUp = false;
jest.mock("@/components/launch-screen", () => ({
  LAUNCH_LIMIT_MS: 1500,
  useHoldLaunch: (waiting: boolean) => mockHoldLaunch(waiting),
  isLaunchScreenUp: () => mockLaunchUp,
}));
const mockLogin = jest.fn();
const mockSignup = jest.fn();
let mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false, isLoading: false };
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    ...mockAuth,
    user: { id: "me" },
    updateUser: jest.fn(),
    login: () => mockLogin(),
    signup: () => mockSignup(),
  }),
}));
jest.mock("expo-router", () => ({
  useIsFocused: () => true,
  router: {
    replace: (...args: unknown[]) => mockRouter.replace(...args),
    back: () => mockRouter.back(),
    dismissTo: (...args: unknown[]) => mockRouter.dismissTo(...args),
    canGoBack: () => mockRouter.canGoBack(),
  },
  useLocalSearchParams: () => ({ token: mockToken }),
  useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect: jest.fn(),
}));

const previewed = (overrides: Partial<InvitePreviewResponseDto> = {}) =>
  Promise.resolve({ data: { data: buildInvitePreview(overrides), meta: {} } });

const refused = (status: number, code?: string) => Promise.reject(createApiError("refused", { status, code }));

const newClient = (gcTime = 0) =>
  new QueryClient({ defaultOptions: { queries: { retry: false, gcTime }, mutations: { retry: false, gcTime: 0 } } });

const app = (client: QueryClient, key?: string) => (
  <QueryClientProvider client={client}>
    <JoinInviteScreen key={key} />
  </QueryClientProvider>
);
const renderScreen = (client = newClient()) => renderWithI18n(app(client));

/** Stamps repeat the copy beside them, so assistive tech skips them. */
const stampText = (text: string) => screen.getByText(text, { includeHiddenElements: true });

const press = async (name: string | RegExp) => userEvent.setup().press(screen.getByRole("button", { name }));

pinDate("2026-12-15T12:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  clearPendingInvite();
  // Without its fade the paper takes a press at once.
  mockLaunchUp = true;
  mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: false, isLoading: false };
  mockLogin.mockResolvedValue(undefined);
  mockSignup.mockResolvedValue(undefined);
  mockToken = "k8Qm2";
  mockRouter.canGoBack.mockReturnValue(true);
  mockPreview.mockImplementation(() => previewed());
  mockJoin.mockResolvedValue({
    data: { data: buildEvent({ id: "roll-1", usage: { members: 25, storageBytes: "0" } }) },
  });
  mockUnblock.mockResolvedValue({ data: undefined });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("06.4 The envelope", () => {
  test("shows whose event it is, its date and how long its photos stay", async () => {
    await renderScreen();

    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.getByText("Sun, 18 Oct")).toBeOnTheScreen();
    expect(screen.getByText("Tue, 17 Nov")).toBeOnTheScreen();
    // The boxes are the organizer's switch; a guest has nothing to pick.
    expect(screen.queryByText("Participant")).not.toBeOnTheScreen();
    expect(screen.queryByText("Viewer")).not.toBeOnTheScreen();
    // Nothing to scan on the invitee's invite.
    expect(screen.queryByLabelText(/^QR code/)).not.toBeOnTheScreen();
    expect(stampText("Invited")).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite for Sam & Jo’s wedding from Sam Rivera")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Join and add photos" })).toBeOnTheScreen();
    expect(mockPreview).toHaveBeenCalledWith({
      path: { token: "k8Qm2" },
      signal: expect.any(AbortSignal),
      throwOnError: true,
    });
    // Signed in, the full answer is enough.
    expect(mockPublicInvite).not.toHaveBeenCalled();
  });

  test("06.5 says a viewer envelope lets them look", async () => {
    mockPreview.mockImplementation(() => previewed({ accessLevel: "VIEWER" }));
    await renderScreen();

    expect(await screen.findByRole("button", { name: "Join to look" })).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite for Sam & Jo’s wedding from Sam Rivera")).toBeOnTheScreen();
  });

  test.each(["Sam Rivera", "Christopher Montgomery", "王小明陈志强"])(
    "names the host on the paper, in text that grows with the phone's: %s",
    async (name) => {
      mockPreview.mockImplementation(() => previewed({ host: { userId: null, name } }));
      await renderScreen();

      expect(await screen.findByLabelText(`Invite for Sam & Jo’s wedding from ${name}`)).toBeOnTheScreen();
      expect(screen.getByText("From")).toBeOnTheScreen();
      expect(screen.getByText(name).props.allowFontScaling).not.toBe(false);
      expect(stampText("Invited")).toBeOnTheScreen();
    },
  );

  test("names nobody when the organizer's profile is gone, and leaves pick-up out on a roll that never closes", async () => {
    mockPreview.mockImplementation(() => previewed({ host: null, galleryClosesAt: null }));
    await renderScreen();

    expect(await screen.findByText("Invited", { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite for Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.queryByText("From")).toBeNull();
    expect(screen.getByText("No end date")).toBeOnTheScreen();
  });

  test("while it loads there is no invite, not even an empty one, and then it is there complete", async () => {
    const pending = deferred<unknown>();
    mockPreview.mockReturnValue(pending.promise);
    await renderScreen();

    expect(screen.queryByTestId("invite-body")).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Join/ })).not.toBeOnTheScreen();
    pending.resolve({ data: { data: buildInvitePreview() } });

    await screen.findByTestId("invite-body");
    expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.getByText("Sun, 18 Oct")).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite for Sam & Jo’s wedding from Sam Rivera")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Join and add photos" })).toBeEnabled();
  });

  test("a slow invite shows a spinner after a moment, not at once, and Back leaves", async () => {
    mockPreview.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    expect(screen.queryByLabelText("Opening the invite")).not.toBeOnTheScreen();
    await press("Back");
    expect(mockRouter.back).toHaveBeenCalledTimes(1);

    expect(await screen.findByLabelText("Opening the invite")).toBeOnTheScreen();
  });

  test("holds the launch screen until it knows what to show", async () => {
    const pending = deferred<unknown>();
    mockPreview.mockReturnValue(pending.promise);
    await renderScreen();
    expect(mockHoldLaunch).toHaveBeenLastCalledWith(true);

    pending.resolve({ data: { data: buildInvitePreview() } });
    await screen.findByTestId("invite-body");
    expect(mockHoldLaunch).toHaveBeenLastCalledWith(false);
  });

  test.each([
    { over: "the dark page it follows", launchUp: false, fades: true },
    { over: "the launch screen, which is fading already", launchUp: true, fades: false },
  ])("the paper fades in: $fades, over $over", async ({ launchUp, fades }) => {
    mockLaunchUp = launchUp;
    await renderScreen();
    const paper = await screen.findByTestId("invite-paper");
    if (fades) expect(paper).toHaveProp("entering", expect.anything());
    else expect(paper).not.toHaveProp("entering", expect.anything());
  });

  test("can't be pressed before it has faded in", async () => {
    mockLaunchUp = false;
    mockJoin.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    const join = await screen.findByRole("button", { name: "Join and add photos" });
    await userEvent.setup().press(join);
    expect(mockJoin).not.toHaveBeenCalled();

    // The view that fades has to stay out of it: on a phone it can keep "none" after its fade.
    const paper = screen.getByTestId("invite-paper");
    expect(paper).not.toHaveProp("pointerEvents");
    await waitFor(() => expect(paper.parent).toHaveProp("pointerEvents", "auto"));
    await userEvent.setup().press(join);
    expect(mockJoin).toHaveBeenCalledTimes(1);
  });

  test("reads the token from the route even when it comes as a list", async () => {
    mockToken = ["k8Qm2", "other"];
    await renderScreen();

    await screen.findByText("Sam & Jo’s wedding");
    expect(mockPreview).toHaveBeenCalledWith(expect.objectContaining({ path: { token: "k8Qm2" } }));
  });
});

describe("06.6 Joining", () => {
  test("joins and opens the event, which says they are in", async () => {
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");

    await press("Join and add photos");

    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: "/events/[id]",
        params: { id: "roll-1", arrival: "joined" },
      }),
    );
    expect(mockJoin).toHaveBeenCalledWith({ body: { invitationUrl: "k8Qm2" }, throwOnError: true });
  });

  test("joins once however often the leader is pressed", async () => {
    const pending = deferred<unknown>();
    mockJoin.mockReturnValue(pending.promise);
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");

    await press("Join and add photos");
    await press("Join and add photos");

    expect(mockJoin).toHaveBeenCalledTimes(1);
    pending.resolve({ data: { data: buildEvent({ id: "roll-1" }) } });
  });

  test("joins once when two taps land together", async () => {
    mockJoin.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    await pressTwice(screen.getByRole("button", { name: "Join and add photos" }));
    await waitFor(() => expect(mockJoin).toHaveBeenCalled());
    expect(mockJoin).toHaveBeenCalledTimes(1);
  });

  test("a failed join can be tried again", async () => {
    mockJoin.mockRejectedValueOnce(new Error("Offline"));
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    await press("Join and add photos");
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    await press("Join and add photos");
    await waitFor(() => expect(mockJoin).toHaveBeenCalledTimes(2));
  });

  test("shows the roll as it is now when it changed since the envelope opened", async () => {
    mockJoin.mockImplementation(() => refused(403, "EVENT_MEMBER_LIMIT_REACHED"));
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_MEMBER_LIMIT_REACHED", memberCount: 30 }));

    await press("Join and add photos");

    expect(await screen.findByText(/All 30 spots are taken\./)).toBeOnTheScreen();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test("without an answer it asks the invite, and opens the event when they are in", async () => {
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    mockJoin.mockRejectedValue(toApiError({ request: {} }));
    mockPreview.mockImplementation(() => previewed({ state: "ALREADY_A_MEMBER", eventId: "roll-1" }));

    await press("Join and add photos");

    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenNthCalledWith(1, {
        pathname: "/events/[id]",
        params: { id: "roll-1", arrival: "joined" },
      }),
    );
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test.each([
    [
      "couldn't join when the invite says they aren't in",
      () => previewed(),
      ["Couldn’t join", "Can’t reach Everglow. Try again in a moment."],
    ],
    [
      "can't confirm it when the invite doesn't answer either",
      () => Promise.reject(toApiError({ request: {} })),
      ["We couldn’t confirm you joined", "Check your connection, then try again."],
    ],
  ])("without an answer says it %s", async (_when, answer, words) => {
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    mockJoin.mockRejectedValue(toApiError({ request: {} }));
    mockPreview.mockImplementation(answer);

    await press("Join and add photos");

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(...words));
    // Asked once more, not over and over while they wait.
    expect(mockPreview).toHaveBeenCalledTimes(2);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Join and add photos" })).toBeEnabled();
  });

  test("a join that never left the phone isn't asked about again", async () => {
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    mockPreview.mockClear();
    mockJoin.mockRejectedValue(createSignInCheckError(new Error("busy")));

    await press("Join and add photos");

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(
        "Couldn’t join",
        expect.stringMatching(/^Everglow can’t check your sign-in right now/),
      ),
    );
    expect(mockPreview).not.toHaveBeenCalled();
  });

  test("says so when joining fails for another reason, and stays on the envelope", async () => {
    mockJoin.mockImplementation(() => refused(429, "RATE_LIMIT_EXCEEDED"));
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");

    await press("Join and add photos");

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn’t join", expect.any(String)));
    expect(screen.getByRole("button", { name: "Join and add photos" })).toBeEnabled();
  });
});

describe("06.7 Already in", () => {
  test("opens the event with a note, and never draws the invite", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "ALREADY_A_MEMBER", eventId: "roll-1" }));
    await renderScreen();

    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: "/events/[id]",
        params: { id: "roll-1", arrival: "already" },
      }),
    );
    // Still in front until the event is there: nothing of the invite, and the launch screen stays.
    expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
    expect(screen.queryByTestId("invite-body")).not.toBeOnTheScreen();
    expect(mockHoldLaunch).toHaveBeenLastCalledWith(true);
  });
});

describe("Opening the same invite again", () => {
  const openedWhileIn = async () => {
    // As in the app, where answers are kept for a while.
    const client = newClient(Infinity);
    mockPreview.mockImplementation(() => previewed({ state: "ALREADY_A_MEMBER", eventId: "roll-1" }));
    const first = await renderScreen(client);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledTimes(1));
    await first.unmount();
    // An answer nobody shows any more is dropped right after, not in the same instant.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    mockRouter.replace.mockClear();
    return client;
  };

  test("after leaving the event, it can be joined again", async () => {
    const client = await openedWhileIn();
    mockPreview.mockImplementation(() => previewed());
    await renderScreen(client);

    await waitFor(() => expect(screen.getByRole("button", { name: "Join and add photos" })).toBeEnabled());
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  test("after being removed from the event, it says so", async () => {
    const client = await openedWhileIn();
    mockPreview.mockImplementation(() => previewed({ state: "REMOVED_FROM_EVENT" }));
    await renderScreen(client);

    expect(await screen.findByText(/^You were removed from this event\./)).toBeOnTheScreen();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("Refusals", () => {
  test("06.8 the roll is full, with the limit the plan sets", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_MEMBER_LIMIT_REACHED", memberCount: 30 }));
    await renderScreen();

    expect(await screen.findByText("All 30 spots are taken. Ask Sam to make room.")).toBeOnTheScreen();
    // One stamp with the reason, no "Returned" over it.
    expect(stampText("Event full")).toBeOnTheScreen();
    expect(screen.queryByText("Returned", { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Sam & Jo’s wedding" })).toBeOnTheScreen();
    expect(screen.queryByLabelText(/QR code/)).not.toBeOnTheScreen();

    await press("Back to your events");
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/events");
  });

  test("06.8 without an organizer's name or a limit, the roll is still full", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_MEMBER_LIMIT_REACHED", host: null }));
    await renderScreen();
    expect(await screen.findByText("All 30 spots are taken. Ask an organizer to make room.")).toBeOnTheScreen();
  });

  test("06.8 on a plan without a limit", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_MEMBER_LIMIT_REACHED", memberLimit: null }));
    await renderScreen();
    expect(await screen.findByText("This event is full. Ask an organizer to make room.")).toBeOnTheScreen();
  });

  test("06.9 an envelope that doesn't open, whatever was wrong with it", async () => {
    mockPreview.mockImplementation(() => refused(404, "NOT_FOUND"));
    await renderScreen();

    expect(
      await screen.findByText("This invite doesn’t open. Try again later, or ask whoever sent it for a new one."),
    ).toBeOnTheScreen();
    // The reason scrolls with large text; what to do next stays in view.
    const scrolls = within(screen.getByTestId("invite-body"));
    expect(scrolls.getByText(/^This invite doesn’t open\./)).toBeOnTheScreen();
    expect(scrolls.queryByRole("button")).not.toBeOnTheScreen();
    expect(stampText("Not valid")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Invite" })).toBeOnTheScreen();
    // Nothing is filled in on an invite that doesn't open.
    expect(screen.queryByText(/so far/)).not.toBeOnTheScreen();

    await press("Scan another");
    expect(mockRouter.replace).toHaveBeenCalledWith("/join");
  });

  test("removed from the event, without saying who did it", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "REMOVED_FROM_EVENT" }));
    await renderScreen();

    expect(
      await screen.findByText("You were removed from this event. Only an organizer can let you back in."),
    ).toBeOnTheScreen();
    expect(stampText("Removed")).toBeOnTheScreen();
  });

  test("an event that was ended names no day while its photos still have one to go", async () => {
    const galleryClosesAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    mockPreview.mockImplementation(() =>
      previewed({ state: "EVENT_GALLERY_CLOSED", galleryState: "CLOSED", galleryClosesAt }),
    );
    await renderScreen();

    expect(await screen.findByText("This event has closed.")).toBeOnTheScreen();
    expect(screen.queryByText(/its photos were removed/)).toBeNull();
  });

  test("06.11 the roll has closed, with the day its photos went", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_GALLERY_CLOSED", galleryState: "CLOSED" }));
    await renderScreen();

    expect(await screen.findByText("This event closed on Tue, 17 Nov and its photos were removed.")).toBeOnTheScreen();
    // Past the pick-up date, the invite says it's gone.
    expect(screen.getByText("Tue, 17 Nov")).toBeOnTheScreen();
    expect(stampText("Closed")).toBeOnTheScreen();
  });

  test("a refusal is stamped large in the middle of the paper, and its button is printed in ink", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_GALLERY_CLOSED", galleryState: "CLOSED" }));
    await renderScreen();
    await screen.findByText(/This event closed on/);

    expect(
      within(screen.getByTestId("invite-stamp-middle")).getByText("Closed", { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.getByText("Back to your events")).toHaveProp("className", expect.stringContaining("text-paper-ink"));
  });

  test("an event ended before it opened says so, and has no end date or photos to speak of", async () => {
    mockPreview.mockImplementation(() =>
      previewed({
        state: "EVENT_GALLERY_CLOSED",
        galleryState: "CLOSED",
        galleryOpensAt: "2026-12-10T12:00:00.000Z",
        galleryClosesAt: "2026-11-17T12:00:00.000Z",
      }),
    );
    await renderScreen();

    expect(await screen.findByText("This event ended on Tue, 17 Nov, before it opened.")).toBeOnTheScreen();
    expect(screen.queryByText("Tue, 17 Nov")).toBeNull();
  });

  test("06.11 closed without a date", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_GALLERY_CLOSED", galleryClosesAt: null }));
    await renderScreen();
    expect(await screen.findByText("This event has closed.")).toBeOnTheScreen();
  });

  test("06.12 joining is on hold while Everglow reviews the roll", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_UNDER_REVIEW" }));
    await renderScreen();

    expect(await screen.findByText("Everglow is reviewing this event. Try the invite again later.")).toBeOnTheScreen();
    expect(stampText("On hold")).toBeOnTheScreen();
    expect(screen.queryByText("Review", { includeHiddenElements: true })).not.toBeOnTheScreen();
  });

  test("a suspended event's invite says so and nothing about the event", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_SUSPENDED", title: null, host: null }));
    await renderScreen();

    expect(
      await screen.findByText("Everglow suspended this event for breaking our terms, so no one can join it."),
    ).toBeOnTheScreen();
    expect(stampText("Suspended")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Invite" })).toBeOnTheScreen();
    expect(screen.getByLabelText("Invite")).toBeOnTheScreen();
    // The paper stays empty: no day, no end date.
    expect(screen.queryByText("Sun, 18 Oct")).not.toBeOnTheScreen();
    expect(screen.queryByText("Tue, 17 Nov")).not.toBeOnTheScreen();

    await press("Back to your events");
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/events");
  });

  test("an event that closed while suspended says it closed, without naming it", async () => {
    mockPreview.mockImplementation(() =>
      previewed({ state: "EVENT_GALLERY_CLOSED", galleryState: "CLOSED", title: null, host: null }),
    );
    await renderScreen();

    expect(await screen.findByText("This event closed on Tue, 17 Nov and its photos were removed.")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Invite" })).toBeOnTheScreen();
  });

  test("an event suspended since its invite opened is no longer named", async () => {
    await renderScreen();
    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();

    mockJoin.mockImplementation(() => refused(403, "EVENT_SUSPENDED"));
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_SUSPENDED", title: null, host: null }));
    await press("Join and add photos");

    expect(
      await screen.findByText("Everglow suspended this event for breaking our terms, so no one can join it."),
    ).toBeOnTheScreen();
    expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
  });

  describe("06.13 You blocked the organizer", () => {
    beforeEach(() => {
      mockPreview.mockImplementation(() =>
        previewed({ state: "ORGANIZER_BLOCKED_BY_CALLER", host: { userId: "user-sam", name: "Sam Rivera" } }),
      );
    });

    test("explains, and unblocks the organizer then joins", async () => {
      await renderScreen();

      expect(
        await screen.findByText("You blocked Sam, who organizes this event. Unblock them to join; they won’t be told."),
      ).toBeOnTheScreen();

      await press("Unblock and join");

      await waitFor(() =>
        expect(mockRouter.replace).toHaveBeenCalledWith({
          pathname: "/events/[id]",
          params: { id: "roll-1", arrival: "joined" },
        }),
      );
      expect(mockUnblock).toHaveBeenCalledWith({ path: { userId: "user-sam" }, throwOnError: true });
      expect(mockUnblock.mock.invocationCallOrder[0]).toBeLessThan(mockJoin.mock.invocationCallOrder[0]);
    });

    test("doesn't join when the unblock fails", async () => {
      mockUnblock.mockImplementation(() => refused(429, "RATE_LIMIT_EXCEEDED"));
      await renderScreen();
      await screen.findByText(/You blocked Sam,/);

      await press("Unblock and join");

      await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn’t unblock", expect.any(String)));
      expect(mockJoin).not.toHaveBeenCalled();
    });

    test("Not now goes back to the rolls", async () => {
      await renderScreen();
      await screen.findByText(/You blocked Sam,/);

      await press("Not now");

      expect(mockRouter.dismissTo).toHaveBeenCalledWith("/events");
      expect(mockUnblock).not.toHaveBeenCalled();
    });
  });
});

describe("When it can't open", () => {
  test("says so and tries again", async () => {
    mockPreview.mockImplementation(() => refused(429, "RATE_LIMIT_EXCEEDED"));
    await renderScreen();

    expect(await screen.findByRole("header", { name: "Couldn’t open the invite" })).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Too many requests. Try again later.");
    mockPreview.mockImplementation(() => previewed());
    await press("Try again");

    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  });

  test("offline, says you're offline instead of waiting, and Back leaves", async () => {
    // With no network React Query pauses the preview rather than failing it.
    onlineManager.setOnline(false);
    try {
      await renderScreen();

      expect(await screen.findByRole("header", { name: "You’re offline" })).toBeOnTheScreen();
      expect(mockPreview).not.toHaveBeenCalled();
      await press("Back");
      expect(mockRouter.back).toHaveBeenCalled();
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
  });
});

test("an invite that doesn't open stays so while it is asked for again", async () => {
  mockPreview.mockImplementation(() => refused(404, "NOT_FOUND"));
  await renderScreen();
  await screen.findByText(/^This invite doesn’t open\./);
  const pending = deferred<unknown>();
  mockPreview.mockReturnValue(pending.promise);
  await act(async () => onlineManager.setOnline(false));
  await act(async () => onlineManager.setOnline(true));

  await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.getByText(/^This invite doesn’t open\./)).toBeOnTheScreen();
  await act(async () => pending.resolve({ data: { data: buildInvitePreview() } }));
  expect(await screen.findByRole("button", { name: "Join and add photos" })).toBeEnabled();
});

describe("Leaving", () => {
  test("goes back the way they came", async () => {
    await renderScreen();
    await screen.findByTestId("invite-body");
    await press("Back");
    expect(mockRouter.back).toHaveBeenCalled();
  });

  test("goes to the rolls when a link opened the app", async () => {
    mockRouter.canGoBack.mockReturnValue(false);
    await renderScreen();
    await screen.findByTestId("invite-body");
    await press("Back");
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/events");
  });
});

describe("Not signed in yet", () => {
  const says = (overrides: Partial<PublicInviteResponseDto> = {}) =>
    mockPublicInvite.mockResolvedValue({
      data: {
        data: {
          title: "Sam & Jo’s wedding",
          description: "Dinner by the lake",
          date: "2026-10-18",
          hostName: "Sam Rivera",
          galleryState: "UPCOMING",
          ...overrides,
        },
        meta: {},
      },
    });

  beforeEach(() => {
    mockAuth = { isAuthenticated: false, isOnboarded: false, isSuspended: false, isLoading: false };
    says();
  });

  test("the app's name is printed in ink on the paper, under a dark clock", async () => {
    const clock = jest.spyOn(StatusBar, "pushStackEntry");
    await renderScreen();
    const name = await screen.findByText("Everglow");
    expect(name).toHaveProp("className", expect.stringContaining("text-paper-ink"));
    expect(name).not.toHaveProp("className", expect.stringContaining("text-text"));
    expect(clock).toHaveBeenLastCalledWith(expect.objectContaining({ barStyle: "dark-content" }));
  });

  test("shows the event's name, host and day, and both ways in", async () => {
    await renderScreen();

    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
    expect(screen.getByText("Sun, 18 Oct")).toBeOnTheScreen();
    expect(screen.getByText("Everyone’s photos from the event go in one gallery. Join to see them.")).toBeOnTheScreen();
    // What it says scrolls with large text; the two ways in stay in view.
    const scrolls = within(screen.getByTestId("invite-body"));
    expect(scrolls.getByText("Create an account or sign in to join.")).toBeOnTheScreen();
    expect(scrolls.queryByRole("button")).not.toBeOnTheScreen();
    // The bar every other page has.
    expect(screen.getByTestId("top-bar-start")).toHaveTextContent("Everglow");
    expect(screen.getByLabelText("Invite for Sam & Jo’s wedding from Sam Rivera")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Create an account" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(screen.queryByLabelText("A sealed invite")).not.toBeOnTheScreen();
    // What this answer doesn't say, the paper doesn't either.
    expect(screen.queryByText("Photos until")).not.toBeOnTheScreen();
    expect(screen.queryByText(/add photos/)).not.toBeOnTheScreen();
    expect(mockPublicInvite).toHaveBeenCalledWith({
      path: { token: "k8Qm2" },
      signal: expect.any(AbortSignal),
      throwOnError: true,
    });
    expect(mockPreview).not.toHaveBeenCalled();
  });

  test("leaves From out when the host has no name", async () => {
    says({ hostName: null });
    await renderScreen();

    expect(await screen.findByText("Sam & Jo’s wedding")).toBeOnTheScreen();
    expect(screen.queryByText("From")).not.toBeOnTheScreen();
  });

  test("waits for the answer, on the launch screen or the dark page, and shows no envelope before it", async () => {
    const pending = deferred<unknown>();
    mockPublicInvite.mockReturnValue(pending.promise);
    await renderScreen();
    expect(screen.queryByTestId("invite-paper")).not.toBeOnTheScreen();
    expect(mockHoldLaunch).toHaveBeenLastCalledWith(true);

    await act(async () => pending.resolve({ data: { data: { title: "Picnic", date: "2026-10-18", hostName: null } } }));
    expect(await screen.findByText("Picnic")).toBeOnTheScreen();
    expect(screen.queryByLabelText("A sealed invite")).not.toBeOnTheScreen();
    expect(mockHoldLaunch).toHaveBeenLastCalledWith(false);
  });

  test("is sealed when that takes long, with both ways in", async () => {
    mockPublicInvite.mockReturnValue(new Promise(() => {}));
    await renderScreen();

    expect(await screen.findByLabelText("A sealed invite", {}, { timeout: 2500 })).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "You’ve been invited\nto an event." })).toBeOnTheScreen();
    expect(stampText("for you")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Create an account" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  test.each([
    ["Everglow has a problem", () => refused(500, "INTERNAL_ERROR")],
    ["there is no connection", () => Promise.reject(createConnectionError(new Error("Network request failed")))],
  ])("stays sealed when %s", async (_, answer) => {
    mockPublicInvite.mockImplementation(answer);
    const client = newClient(Infinity);
    client.setDefaultOptions({ queries: { gcTime: Infinity, retryDelay: 0 } });
    await renderScreen(client);

    await waitFor(() =>
      expect(client.getQueryCache().findAll({ predicate: (query) => query.state.status === "error" })).toHaveLength(1),
    );
    expect(screen.getByLabelText("A sealed invite")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Create an account" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  test("an invite that doesn't work says so, and offers no account", async () => {
    mockPublicInvite.mockImplementation(() => refused(404, "NOT_FOUND"));
    mockRouter.canGoBack.mockReturnValue(false);
    await renderScreen();

    expect(
      await screen.findByText("This invite doesn’t open. Try again later, or ask whoever sent it for a new one."),
    ).toBeOnTheScreen();
    expect(stampText("Not valid")).toBeOnTheScreen();
    expect(mockPublicInvite).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Create an account" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeOnTheScreen();
    // The scanner needs an account.
    expect(screen.queryByRole("button", { name: "Scan another" })).not.toBeOnTheScreen();

    await userEvent.setup().press(screen.getAllByRole("button", { name: "Back" }).at(-1)!);
    expect(mockRouter.replace).toHaveBeenCalledWith("/login");
  });

  test("a closed event says so, and offers no account", async () => {
    says({ galleryState: "CLOSED" });
    await renderScreen();

    expect(await screen.findByText("This event has closed.")).toBeOnTheScreen();
    expect(stampText("Closed")).toBeOnTheScreen();
    expect(screen.getByRole("header", { name: "Sam & Jo’s wedding" })).toBeOnTheScreen();
    expect(screen.queryByText("Photos until")).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Create an account" })).not.toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Back to your events" })).not.toBeOnTheScreen();
  });

  test("a closed event says nothing about photos, since it may have ended before it opened", async () => {
    says({ galleryState: "CLOSED", date: "2026-12-10" });
    await renderScreen();

    expect(await screen.findByText("This event has closed.")).toBeOnTheScreen();
    expect(screen.queryByText(/photos were removed/)).not.toBeOnTheScreen();
  });

  test("Back from a closed event that opened the app goes to the welcome", async () => {
    says({ galleryState: "CLOSED" });
    mockRouter.canGoBack.mockReturnValue(false);
    await renderScreen();
    await screen.findByText("This event has closed.");

    await userEvent.setup().press(screen.getAllByRole("button", { name: "Back" }).at(-1)!);
    expect(mockRouter.replace).toHaveBeenCalledWith("/login");
  });

  test.each([
    ["Create an account", mockSignup, mockLogin],
    ["Sign in", mockLogin, mockSignup],
  ])("%s opens its own form, and lands on the invite afterwards", async (name, opened, other) => {
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");

    await press(name);

    expect(opened).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(takeLandingRoute()).toBe("/join/k8Qm2");
  });

  test("keeps the invite from the sealed envelope too", async () => {
    mockPublicInvite.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    await screen.findByLabelText("A sealed invite", {}, { timeout: 2500 });

    await press("Create an account");

    expect(takeLandingRoute()).toBe("/join/k8Qm2");
  });

  test.each([
    ["Create an account", mockSignup],
    ["Sign in", mockLogin],
  ])("says so when %s fails, and can be tried again", async (name, opened) => {
    opened.mockRejectedValue(new Error("Auth0 is not configured"));
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");

    await press(name);

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn’t sign in", "Auth0 is not configured"));
    await press(name);
    expect(opened).toHaveBeenCalledTimes(2);
  });

  test.each([
    ["Create an account", "Sign in", mockSignup],
    ["Sign in", "Create an account", mockLogin],
  ])("while %s is open only it spins, and neither can be tapped", async (name, other, opened) => {
    opened.mockImplementation(() => {
      mockAuth = { ...mockAuth, isLoading: true };
      return new Promise(() => {});
    });
    await renderScreen();
    await screen.findByText("Sam & Jo’s wedding");
    await press(name);

    expect(screen.getByRole("button", { name })).toBeBusy();
    expect(screen.getByRole("button", { name: other })).not.toBeBusy();
    expect(screen.getByRole("button", { name: other })).toBeDisabled();
  });
});

describe("Signing in from an invite", () => {
  const signedIn = { isAuthenticated: true, isOnboarded: true, isSuspended: false, isLoading: false };
  beforeEach(() => {
    mockAuth = { isAuthenticated: false, isOnboarded: false, isSuspended: false, isLoading: false };
    mockPublicInvite.mockResolvedValue({
      data: { data: { title: "Sam & Jo’s wedding", date: "2026-10-18", hostName: "Sam Rivera" } },
    });
  });

  test("keeps the paper they had until their own answer is there, then changes what is on it", async () => {
    const pending = deferred<unknown>();
    mockPreview.mockReturnValue(pending.promise);
    const client = newClient();
    const { rerender } = await renderScreen(client);
    await screen.findByText("Sam Rivera");

    mockAuth = signedIn;
    await rerender(app(client));
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
    // The auth context then opens the same invite again, in a new screen.
    await rerender(app(client, "again"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const paper = screen.getByTestId("invite-paper");
    expect(paper).not.toHaveProp("entering", expect.anything());
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Create an account" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(mockPublicInvite).toHaveBeenCalledTimes(1);

    await act(async () => pending.resolve({ data: { data: buildInvitePreview() } }));
    expect(await screen.findByRole("button", { name: "Join and add photos" })).toBeEnabled();
    expect(screen.getByTestId("invite-paper")).toBe(paper);
    expect(screen.getByText("Tue, 17 Nov")).toBeOnTheScreen();
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
  });

  /** Signed in from the paper with `way`, in the new screen the auth context opens for the same invite. */
  const signIn = async (way: "Sign in" | "Create an account" = "Sign in") => {
    const client = newClient(Infinity);
    const { rerender } = await renderScreen(client);
    await screen.findByText("Sam Rivera");
    await press(way);
    mockAuth = signedIn;
    await rerender(app(client, "again"));
  };
  const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

  test.each([
    { way: "Sign in", other: "Create an account" },
    { way: "Create an account", other: "Sign in" },
  ] as const)("a slow answer after $way gets Back and a loading sign on that button", async ({ way, other }) => {
    const says = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => {});
    mockPreview.mockReturnValue(new Promise(() => {}));
    await signIn(way);
    // A normal answer is there before this, so neither flickers.
    await wait(400);
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: way })).not.toBeBusy();
    expect(says).not.toHaveBeenCalled();

    expect(await screen.findByRole("button", { name: "Back" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: way })).toBeBusy();
    expect(screen.getByRole("button", { name: other })).not.toBeBusy();
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
    expect(says).toHaveBeenCalledTimes(1);
    expect(says).toHaveBeenCalledWith("Opening the invite", { queue: true });

    mockRouter.canGoBack.mockReturnValue(false);
    await press("Back");
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/events");
  });

  test("trying again after a failure stays on the dark page until the invite is there", async () => {
    mockPreview.mockImplementation(() => refused(429, "RATE_LIMIT_EXCEEDED"));
    await signIn();
    await screen.findByRole("header", { name: "Couldn’t open the invite" });

    const pending = deferred<unknown>();
    mockPreview.mockReturnValue(pending.promise);
    await press("Try again");
    await wait(20);
    expect(screen.queryByTestId("invite-paper")).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Back" })).toBeOnTheScreen();
    expect(await screen.findByLabelText("Opening the invite")).toBeOnTheScreen();

    await act(async () => pending.resolve({ data: { data: buildInvitePreview() } }));
    expect(await screen.findByRole("button", { name: "Join and add photos" })).toBeEnabled();
  });

  test("a suspended event loses the name the paper had", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "EVENT_SUSPENDED", title: null, host: null }));
    const client = newClient();
    const { rerender } = await renderScreen(client);
    await screen.findByText("Sam & Jo’s wedding");
    mockAuth = signedIn;
    await rerender(app(client));

    await waitFor(() => expect(stampText("Suspended")).toBeOnTheScreen());
    expect(screen.queryByText("Sam & Jo’s wedding")).not.toBeOnTheScreen();
  });

  test("goes from that paper to an event they are already in", async () => {
    mockPreview.mockImplementation(() => previewed({ state: "ALREADY_A_MEMBER", eventId: "roll-1" }));
    const client = newClient();
    const { rerender } = await renderScreen(client);
    await screen.findByText("Sam Rivera");
    mockAuth = signedIn;
    await rerender(app(client));

    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Sam Rivera")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /^Join/ })).not.toBeOnTheScreen();
  });
});

describe("Signed in but not ready to join", () => {
  test("finishes onboarding first, with the invite waiting", async () => {
    mockAuth = { isAuthenticated: true, isOnboarded: false, isSuspended: false, isLoading: false };
    await renderScreen();

    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith("/onboarding"));
    expect(takePendingInvite()).toBe("k8Qm2");
    expect(mockPreview).not.toHaveBeenCalled();
  });

  test("a suspended account goes to its own screen", async () => {
    mockAuth = { isAuthenticated: true, isOnboarded: true, isSuspended: true, isLoading: false };
    await renderScreen();

    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/account-suspended"));
    expect(mockPreview).not.toHaveBeenCalled();
    expect(takePendingInvite()).toBeNull();
  });
});
