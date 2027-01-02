import { pinDate } from "@/testing/pin-date";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { Alert, Share } from "react-native";
import { buildEvent } from "../testing/fixtures";
import { useInviteScreen } from "./use-invite-screen";

type QueryState = { data?: unknown; isLoading?: boolean; isError?: boolean };

const mockEventRefetch = jest.fn();
let mockEvent: QueryState = {};
jest.mock("../api/queries", () => ({
  useEventQuery: () => ({ isLoading: false, isError: false, ...mockEvent, refetch: mockEventRefetch }),
  useListedEvent: () => null,
}));
jest.mock("../api/refusals", () => ({ useIsRefused: () => false }));
const mockRegenerate = jest.fn();
let mockRegenerating = false;
jest.mock("../api/mutations", () => ({
  useRegenerateInviteMutation: () => ({ mutateAsync: mockRegenerate, isPending: mockRegenerating }),
}));
jest.mock("../api/invite-resets", () => ({ useIsResettingInvite: () => mockRegenerating }));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1", details: { name: "Ada Lovelace" } } }),
}));
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
  useLocalSearchParams: () => ({ id: "event-1" }),
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const share = jest.spyOn(Share, "share");

const render = () => renderHook(() => useInviteScreen(), { wrapper: I18nProvider });

pinDate("2026-12-15T12:00:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  mockRegenerating = false;
  mockRegenerate.mockResolvedValue({});
  share.mockResolvedValue({ action: Share.sharedAction });
  mockEvent = {
    data: buildEvent({
      title: "Nadia turns 30",
      date: "2026-11-07",
      // The last minute of 14 November in Vancouver: already the 15th in Toronto and Halifax.
      timezone: "America/Vancouver",
      galleryClosesAt: "2026-11-15T06:59:59.999Z",
      usage: { members: 18, storageBytes: "0" },
    }),
  };
});

test("fills the participant envelope in first", async () => {
  const { result } = await render();

  expect(result.current.invite).toEqual({
    title: "Nadia turns 30",
    from: "Ada Lovelace",
    startsAt: "Sat, 7 Nov",
    pickUpBy: "Sat, 14 Nov",
    admits: "participant",
    accessibilityLabel: "Participant invite for Nadia turns 30",
  });
  expect(result.current.invitationUrl).toBe("https://everglow.social/join/weekend");
});

test("switches to the viewer envelope and its own link", async () => {
  const { result } = await render();
  await act(() => result.current.onSelectKind("viewer"));

  expect(result.current.kind).toBe("viewer");
  expect(result.current.invite).toMatchObject({
    admits: "viewer",
    accessibilityLabel: "Viewer invite for Nadia turns 30",
  });
  expect(result.current.invitationUrl).toBe("https://everglow.social/join/weekend-viewer");
});

test("a roll that never closes has no pick-up date", async () => {
  mockEvent = { data: buildEvent({ galleryClosesAt: null }) };
  const { result } = await render();
  expect(result.current.invite?.pickUpBy).toBe("No end date");
});

test("sends anyone but an organizer back to the roll", async () => {
  mockEvent = { data: buildEvent({ accessLevel: "PARTICIPANT" }) };
  const { result } = await render();

  expect(result.current.invite).toBeNull();
  expect(mockReplace).toHaveBeenCalledWith("/events/event-1");
});

test("waits for the roll before filling anything in", async () => {
  mockEvent = { isLoading: true };
  const { result } = await render();

  expect(result.current).toMatchObject({ isLoading: true, invite: null, invitationUrl: null });
  expect(mockReplace).not.toHaveBeenCalled();
});

test("asks for the event again after a failure", async () => {
  mockEvent = { isError: true };
  const { result } = await render();
  expect(result.current.loadFailure).toMatchObject({ offline: false, message: "Something went wrong. Try again." });

  result.current.onRetry();
  expect(mockEventRefetch).toHaveBeenCalledTimes(1);
});

test("closing goes back, or to the roll when there is nothing to go back to", async () => {
  const { result } = await render();
  result.current.onClose();
  expect(mockBack).toHaveBeenCalledTimes(1);

  mockCanGoBack = false;
  result.current.onClose();
  expect(mockReplace).toHaveBeenCalledWith("/events/event-1");
});

test("05.3 shares the envelope's link through the share sheet", async () => {
  const { result } = await render();
  await act(() => result.current.onShare());

  expect(share).toHaveBeenCalledWith({
    message:
      "Join Nadia turns 30 on Everglow. Everyone’s photos go in one place.\nhttps://everglow.social/join/weekend",
  });
});

test("says when the share sheet couldn't open", async () => {
  share.mockRejectedValueOnce(new Error("No share sheet"));
  const { result } = await render();
  await act(() => result.current.onShare());

  expect(alert).toHaveBeenCalledWith("Couldn’t share the link", expect.any(String));
});

test("05.5 the reset slip asks which envelope, starting on the one on the table, and says who stays", async () => {
  const { result } = await render();
  await act(() => result.current.onSelectKind("viewer"));
  await act(() => result.current.onReset());

  expect(result.current.reset).toEqual({
    visible: true,
    choice: "viewer",
    choices: [
      { key: "participant", title: "Participant", description: "For people who add photos" },
      { key: "viewer", title: "Viewer", description: "For people who only look" },
    ],
    body: "Its QR and link stop working at once and you get new ones. The other invite keeps working, and the 18 people already in stay.",
    isResetting: false,
  });
});

test("resetting the other envelope from the slip rotates that one and shows it", async () => {
  const { result } = await render();
  await act(() => result.current.onReset());
  await act(() => result.current.onSelectResetKind("viewer"));
  await act(() => result.current.onConfirmReset());

  expect(mockRegenerate).toHaveBeenCalledWith("VIEWER");
  expect(result.current.kind).toBe("viewer");
});

test("resetting rotates only the chosen envelope and closes the slip", async () => {
  const { result } = await render();
  await act(() => result.current.onSelectKind("viewer"));
  await act(() => result.current.onReset());
  await act(() => result.current.onConfirmReset());

  expect(mockRegenerate).toHaveBeenCalledWith("VIEWER");
  expect(result.current.reset.visible).toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test("a failed reset closes the slip and says why", async () => {
  mockRegenerate.mockRejectedValueOnce(new Error("Too many requests"));
  const { result } = await render();
  await act(() => result.current.onReset());
  await act(() => result.current.onConfirmReset());

  expect(result.current.reset.visible).toBe(false);
  expect(alert).toHaveBeenCalledWith("Couldn’t reset the invite", expect.any(String));
});

test("the slip stays while a reset is on its way", async () => {
  mockRegenerating = true;
  const { result } = await render();
  await act(() => result.current.onReset());
  await act(() => result.current.onCloseReset());
  expect(result.current.reset.visible).toBe(true);
});

test("one person on the roll reads in the singular", async () => {
  mockEvent = { data: buildEvent({ usage: { members: 1, storageBytes: "0" } }) };
  const { result } = await render();
  expect(result.current.reset.body).toMatch(/the person already in stays\.$/);
});

test("05.6 a closed roll's envelope is shut, with the day its photos went", async () => {
  mockEvent = {
    data: buildEvent({
      galleryState: "CLOSED",
      // Noon on the event's clock (UTC in the fixture), whatever the machine's.
      galleryClosesAt: "2026-09-21T12:00:00.000Z",
      invites: [],
    }),
  };
  const { result } = await render();

  expect(result.current.state).toBe("closed");
  expect(result.current.shut).toEqual({
    state: "closed",
    stamp: "Closed",
    stampLine: "No one new",
    body: "closed.body",
    date: "Mon, 21 Sep",
  });
  expect(result.current.invite).toMatchObject({ admits: "participant", pickUpBy: "Mon, 21 Sep" });
  expect(result.current.invitationUrl).toBeNull();
});

test("a closed event under review doesn't say that its photos were removed", async () => {
  mockEvent = {
    data: buildEvent({ galleryState: "CLOSED", status: "UNDER_REVIEW", galleryClosesAt: "2026-09-21T12:00:00.000Z" }),
  };
  const { result } = await render();
  expect(result.current.shut).toMatchObject({ state: "closed", body: "closed.bodyPhotosKept", date: "Mon, 21 Sep" });
});

test("05.7 a roll under review is on hold, and its links are kept back", async () => {
  mockEvent = { data: buildEvent({ status: "UNDER_REVIEW" }) };
  const { result } = await render();
  await act(() => result.current.onSelectKind("viewer"));

  expect(result.current.shut).toEqual({
    state: "onHold",
    stamp: "On hold",
    stampLine: "In review",
    body: "onHold.body",
    date: undefined,
  });
  expect(result.current.invite?.admits).toBe("participant");
  expect(result.current.invitationUrl).toBeNull();
});

test("a suspended roll's envelope is shut too", async () => {
  mockEvent = { data: buildEvent({ status: "SUSPENDED" }) };
  const { result } = await render();
  expect(result.current.shut).toMatchObject({ state: "suspended", stamp: "Suspended" });
});

test("an open roll's envelope is not shut", async () => {
  const { result } = await render();
  expect(result.current).toMatchObject({ state: "open", shut: null });
});
