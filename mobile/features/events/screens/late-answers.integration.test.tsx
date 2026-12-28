import { createApiError } from "@/lib/api/errors";
import { goBack, openOver, pathInFront, renderRoutes, settle } from "@/testing/render-routes";
import { act, screen, userEvent, waitFor } from "@testing-library/react-native";
import { router, type Href } from "expo-router";
// Observe the native alert boundary without replacing screen hooks.
// eslint-disable-next-line no-restricted-imports
import { Alert } from "react-native";
import { buildEvent, buildInvitePreview, buildParticipant, deferred } from "../testing/fixtures";
import EndEarlyScreen from "./end-early-screen";
import JoinInviteScreen from "./join-invite-screen";

const mockPreview = jest.fn();
const mockJoin = jest.fn();
const mockDeactivate = jest.fn();
let mockSignedIn = true;
const mockEvent = buildEvent({ id: "event-1", galleryState: "OPEN", photoCount: 148 });
const mockParticipants = [buildParticipant({ userId: "me", accessLevel: "ORGANIZER" })];
jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));
jest.mock("@/lib/api/generated", () => ({
  eventsControllerPreviewInvite: () => mockPreview(),
  eventsControllerJoin: () => mockJoin(),
  eventsControllerDeactivate: () => mockDeactivate(),
  publicInvitesControllerFindOne: () =>
    Promise.resolve({ data: { data: { title: "Picnic", date: "2026-10-18", hostName: "Sam Rivera" } } }),
  eventsControllerFindOne: () => Promise.resolve({ data: { data: mockEvent } }),
  eventsControllerGetParticipants: () => Promise.resolve({ data: { data: mockParticipants } }),
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({
    isAuthenticated: mockSignedIn,
    isOnboarded: mockSignedIn,
    isSuspended: false,
    user: mockSignedIn ? { id: "me" } : null,
  }),
}));
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));
// The real router reads the safe area through its context, which the shared native mocks leave out.
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: "America/Toronto" }],
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const Blank = () => null;
const routes = {
  "events/index": Blank,
  "events/[id]/index": Blank,
  "events/[id]/end-early": EndEarlyScreen,
  "join/[token]": JoinInviteScreen,
};

/** Opens the screen over `from` and presses its button, with the answer still on its way. */
const send = async (from: string, href: Href, button: string, request: jest.Mock) => {
  const answer = deferred<unknown>();
  request.mockReturnValueOnce(answer.promise);
  await renderRoutes(routes, from);
  await openOver(href);
  await screen.findByRole("button", { name: button });
  // The invite takes no press before it has faded in.
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
  await userEvent.setup().press(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  return answer;
};
const sendJoin = () => send("/events", "/join/k8Qm2", "Join and add photos", mockJoin);
const sendEnd = () => send("/events/event-1", "/events/event-1/end-early", "End and remove 148 photos", mockDeactivate);

const joined = { data: { data: mockEvent } };
const ended = { data: { data: buildEvent({ id: "event-1", galleryState: "CLOSED" }) } };

beforeEach(() => {
  jest.clearAllMocks();
  mockSignedIn = true;
  mockPreview.mockReset().mockResolvedValue({ data: { data: buildInvitePreview() } });
  mockJoin.mockReset();
  mockDeactivate.mockReset();
});

describe("a join that is answered late", () => {
  /** The invite asked for again after joining says they are in. */
  const inNow = () =>
    mockPreview.mockResolvedValue({
      data: { data: buildInvitePreview({ state: "ALREADY_A_MEMBER", eventId: "event-1" }) },
    });

  test("opens nothing once the invite was left", async () => {
    const answer = await sendJoin();
    await goBack();
    inNow();
    await act(async () => answer.resolve(joined));
    await settle();
    expect(pathInFront()).toBe("/events");
  });

  test("leaves an event opened over the invite in front, and opens the joined one on the way back", async () => {
    const answer = await sendJoin();
    await openOver("/events/other");
    inNow();
    await act(async () => answer.resolve(joined));
    await settle();
    expect(pathInFront()).toBe("/events/other");

    await goBack();
    expect(pathInFront()).toBe("/events/event-1");
  });

  test("says why it failed only when the invite is in front again", async () => {
    const answer = await sendJoin();
    await openOver("/events/other");
    await act(async () => answer.reject(createApiError("Down", { status: 500 })));
    await settle();
    expect(alert).not.toHaveBeenCalled();

    await goBack();
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

test("Back from an invite that is slow after signing in leaves it, also when its answer comes later", async () => {
  const answer = deferred<unknown>();
  mockPreview.mockReturnValue(answer.promise);
  mockSignedIn = false;
  await renderRoutes({ ...routes, login: Blank }, "/login");
  await openOver("/join/k8Qm2");
  await screen.findByText("Sam Rivera");
  // As the auth context opens the waiting invite once they are in.
  mockSignedIn = true;
  await act(async () => {
    router.dismissAll();
    router.replace("/join/k8Qm2");
  });

  await userEvent.setup().press(await screen.findByRole("button", { name: "Back" }));
  await settle();
  expect(pathInFront()).toBe("/events");

  await act(async () =>
    answer.resolve({ data: { data: buildInvitePreview({ state: "ALREADY_A_MEMBER", eventId: "event-1" }) } }),
  );
  await settle();
  expect(pathInFront()).toBe("/events");
});

describe("an early end that is answered late", () => {
  test("goes back no further once the screen was left", async () => {
    const answer = await sendEnd();
    await goBack();
    await act(async () => answer.resolve(ended));
    await settle();
    expect(pathInFront()).toBe("/events/event-1");
  });

  test("leaves an event opened over it in front, and goes back to the ended one after", async () => {
    const answer = await sendEnd();
    await openOver("/events/other");
    await act(async () => answer.resolve(ended));
    await settle();
    expect(pathInFront()).toBe("/events/other");

    await goBack();
    expect(pathInFront()).toBe("/events/event-1");
  });
});
