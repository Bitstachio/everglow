import { I18nProvider } from "@/providers/i18n-provider";
// The phone's own network state decides whether a request can have left it.
import { onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { Alert } from "react-native";
import { runAccountCleared } from "@/lib/account-cleared";
import { toApiError } from "@/lib/api/errors";
import { useDeleteAccountScreen } from "./use-delete-account-screen";

const mockDelete = jest.fn();
const mockLogout = jest.fn();
let mockSuspended = false;
let mockSub = "auth0|me";
jest.mock("@/features/events/lib/upload-queue", () => ({ useUnsentPhotoCount: () => 0 }));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "me" }, identity: { sub: mockSub }, isSuspended: mockSuspended, logout: mockLogout }),
}));
jest.mock("../api/mutations", () => ({
  useDeleteProfileMutation: () => ({ mutateAsync: mockDelete }),
}));
const preview = (id: string, title: string, outcome: string) => ({ eventId: id, title, outcome });
const mockPreviewQuery = jest.fn();
const mockRefetch = jest.fn();
let mockPreview: { data?: { events: unknown[] }; isError: boolean; isPlaceholderData?: boolean } = { isError: false };
jest.mock("../api/queries", () => ({
  useDeletionPreviewQuery: (photos: string) => {
    mockPreviewQuery(photos);
    return { ...mockPreview, refetch: mockRefetch };
  },
}));
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), canGoBack: () => mockCanGoBack, replace: (href: string) => mockReplace(href) },
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const render = () => renderHook(() => useDeleteAccountScreen(), { wrapper: I18nProvider });

beforeEach(() => {
  jest.clearAllMocks();
  runAccountCleared("signedOut");
  onlineManager.setOnline(true);
  mockSuspended = false;
  mockSub = "auth0|me";
  mockCanGoBack = true;
  mockPreview = {
    isError: false,
    data: {
      events: [
        preview("e1", "Nadia turns 30", "HANDED_OVER"),
        preview("e2", "Picnic, just me", "DELETED"),
        preview("e4", "On hold", "KEPT_FOR_REVIEW"),
      ],
    },
  };
  mockDelete.mockResolvedValue(undefined);
  mockLogout.mockResolvedValue(undefined);
});

test("lists the rolls you organize alone with what the API says deleting would do to each", async () => {
  const { result } = await render();
  // Before a choice, what Leave them would do.
  expect(mockPreviewQuery).toHaveBeenLastCalledWith("KEEP");
  expect(result.current.showEvents).toBe(true);
  expect(result.current.rolls).toEqual([
    { id: "e1", title: "Nadia turns 30", fate: "HANDED_OVER" },
    { id: "e2", title: "Picnic, just me", fate: "DELETED" },
    { id: "e4", title: "On hold", fate: "KEPT_FOR_REVIEW" },
  ]);
});

test("asks again with the photos choice, which can change an outcome", async () => {
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("DELETE"));
  expect(mockPreviewQuery).toHaveBeenLastCalledWith("DELETE");
});

test("leaves the rolls out when you organize none alone", async () => {
  mockPreview = { isError: false, data: { events: [] } };
  const { result } = await render();
  expect(result.current.showEvents).toBe(false);
});

test("says when the rolls couldn't load, and tries again", async () => {
  mockPreview = { isError: true };
  const { result } = await render();
  expect(result.current).toMatchObject({
    showEvents: true,
    eventsFailure: { offline: false, message: "Something went wrong. Try again." },
    rolls: [],
  });
  result.current.onRetryEvents();
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

test("a suspended account sees its rolls too, and goes back to its own screen", async () => {
  mockSuspended = true;
  mockCanGoBack = false;
  const { result } = await render();
  expect(result.current.rolls).toHaveLength(3);
  result.current.onBack();
  expect(mockReplace).toHaveBeenCalledWith("/account-suspended");
});

test("nothing is deleted until a photos choice is made", async () => {
  const { result } = await render();
  await act(() => result.current.ask.onConfirm());
  expect(mockDelete).not.toHaveBeenCalled();
});

test.each(["KEEP", "DELETE"] as const)("deletes with %s, then signs out onto Deleted", async (choice) => {
  const { result } = await render();
  await act(() => result.current.onChoosePhotos(choice));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockDelete).toHaveBeenCalledWith(choice);
  expect(mockLogout).toHaveBeenCalledWith(`/account-deleted?photos=${choice}`, "accountDeleted");
});

test("an Apple account lands on Deleted told where to remove Everglow from its Apple ID", async () => {
  mockSub = "apple|001.abc";
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockLogout).toHaveBeenCalledWith("/account-deleted?photos=KEEP&apple=1", "accountDeleted");
});

test("deletion being unavailable says nothing was deleted, and the button works again", async () => {
  mockDelete.mockRejectedValueOnce(
    toApiError({ response: { status: 503, data: { code: "ACCOUNT_DELETION_UNAVAILABLE" } } }),
  );
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(alert).toHaveBeenCalledWith(
    "Can’t delete your account right now",
    "Deleting accounts isn't working right now. Nothing was deleted. Try again later.",
  );
  expect(result.current.isDeleting).toBe(false);
  expect(mockLogout).not.toHaveBeenCalled();
});

test("a server error says deleting may have started, since it can come before or after that", async () => {
  mockDelete.mockRejectedValueOnce(toApiError({ response: { status: 500, data: { code: "INTERNAL_ERROR" } } }));
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("DELETE"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(alert).toHaveBeenCalledWith("Couldn’t delete your account", "Deleting may already have started. Try again.");
});

test("a deletion the background job is finishing leaves the sign-out to the auth context", async () => {
  mockDelete.mockRejectedValueOnce(
    toApiError({ response: { status: 401, data: { code: "ACCOUNT_DELETION_IN_PROGRESS" } } }),
  );
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(alert).not.toHaveBeenCalled();
  expect(mockLogout).not.toHaveBeenCalled();
});

const refusedWith = (code: string) => toApiError({ response: { status: 401, data: { code } } });
const lostAnswer = () => toApiError({ request: {}, message: "timeout of 10000ms exceeded" });
const failedPartWay = () => toApiError({ response: { status: 500, data: { code: "INTERNAL_ERROR" } } });

test.each([
  ["the first tap", undefined],
  ["a tap after one whose answer was lost", lostAnswer()],
])("%s told the account was deleted lands on Deleted", async (_case, firstAnswer) => {
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  if (firstAnswer) {
    mockDelete.mockRejectedValueOnce(firstAnswer);
    await act(async () => {
      result.current.ask.onConfirm();
    });
  }
  alert.mockClear();

  mockDelete.mockRejectedValueOnce(refusedWith("ACCOUNT_DELETED"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(alert).not.toHaveBeenCalled();
  expect(mockLogout).toHaveBeenCalledTimes(1);
  expect(mockLogout).toHaveBeenCalledWith(
    firstAnswer ? "/account-deleted?photos=KEEP" : "/account-deleted",
    "accountDeleted",
  );
});

// The account may still be there: saying "deleted" could be false, and saying nothing could pass for it.
test.each([
  ["the first tap", undefined],
  ["a tap after one whose answer was lost", lostAnswer()],
  ["a tap after one that failed part way", failedPartWay()],
])("a session that ends on %s never says the account was deleted, and says to check", async (_case, firstAnswer) => {
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  if (firstAnswer) {
    mockDelete.mockRejectedValueOnce(firstAnswer);
    await act(async () => {
      result.current.ask.onConfirm();
    });
  }
  alert.mockClear();

  mockDelete.mockRejectedValueOnce(refusedWith("UNAUTHORIZED"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockLogout).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith(
    "We couldn’t confirm your account was deleted",
    "You were signed out first. Sign in again to check. If your account is still there, delete it again.",
  );
});

test.each([
  ["the server took too long", lostAnswer()],
  ["the server couldn't be reached", toApiError({ response: { status: 504 } })],
])("%s: says it couldn't be confirmed, not that it failed", async (_case, error) => {
  mockDelete.mockRejectedValueOnce(error);
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => result.current.ask.onConfirm());
  expect(alert.mock.calls).toEqual([
    [
      "We couldn’t confirm your account was deleted",
      "Deleting may already have started. Check your connection and try again.",
    ],
  ]);
  expect(mockLogout).not.toHaveBeenCalled();
  expect(result.current.isDeleting).toBe(false);
});

test("a failed delete says so, stays signed in and can be tried again", async () => {
  mockDelete.mockRejectedValueOnce(new Error("Offline"));
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(alert).toHaveBeenCalledWith("Couldn’t delete your account", undefined);
  expect(mockLogout).not.toHaveBeenCalled();
  expect(result.current.isDeleting).toBe(false);

  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockDelete).toHaveBeenCalledTimes(2);
  expect(mockLogout).toHaveBeenCalledTimes(1);
});

test("a second tap while deleting is ignored", async () => {
  let finish!: () => void;
  mockDelete.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("DELETE"));
  await act(async () => {
    result.current.ask.onConfirm();
    result.current.ask.onConfirm();
  });
  expect(mockDelete).toHaveBeenCalledTimes(1);
  await act(async () => finish());
});

test("stays deleting while Auth0 clears the session, so the leader can't be pressed again", async () => {
  mockLogout.mockReturnValue(new Promise<void>(() => {}));
  const { result } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockLogout).toHaveBeenCalledTimes(1);
  expect(result.current.isDeleting).toBe(true);

  await act(async () => {
    result.current.ask.onConfirm();
  });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

test("still says so after the screen was left, so it can't pass for done", async () => {
  let fail!: (reason: Error) => void;
  mockDelete.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
  const { result, unmount } = await render();
  await act(() => result.current.onChoosePhotos("KEEP"));
  await act(() => result.current.ask.onConfirm());
  await unmount();

  await act(async () => fail(toApiError({ request: {} })));

  expect(alert).toHaveBeenCalledWith("We couldn’t confirm your account was deleted", expect.any(String));
});

describe("the question before it", () => {
  const ask = async (choice: "KEEP" | "DELETE" = "KEEP") => {
    const { result } = await render();
    await act(() => result.current.onChoosePhotos(choice));
    await act(() => result.current.onDelete());
    return result;
  };

  test("opens with a choice made, and neither that nor closing it sends anything", async () => {
    const { result } = await render();
    await act(() => result.current.onDelete());
    expect(result.current.ask.visible).toBe(false);

    await act(() => result.current.onChoosePhotos("KEEP"));
    await act(() => result.current.onDelete());
    expect(result.current.ask.visible).toBe(true);
    await act(() => result.current.ask.onClose());
    expect(result.current.ask.visible).toBe(false);
    expect(result.current.photos).toBe("KEEP");
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  test.each([
    ["KEEP", "The photos you added stay in their events until each one closes, without your name."],
    ["DELETE", "Every photo you added is deleted for everyone."],
  ] as const)("says what happens to the photos with %s", async (choice, photos) => {
    mockPreview = { isError: false, data: { events: [preview("e1", "Nadia turns 30", "HANDED_OVER")] } };
    expect((await ask(choice)).current.ask.body).toBe(`${photos} This can’t be undone.`);
  });

  test.each([
    ["one", { events: [preview("e2", "Picnic, just me", "DELETED")] }, "Picnic, just me is deleted with its photos."],
    [
      "more",
      { events: [preview("a", "A", "DELETED"), preview("b", "B", "HANDED_OVER"), preview("c", "C", "DELETED")] },
      "2 events are deleted with their photos.",
    ],
    [
      "not known",
      undefined,
      "Events with no one else in them are deleted with their photos, unless Everglow is reviewing them.",
    ],
  ])("names what goes with it: %s", async (_case, data, sentence) => {
    mockPreview = { isError: !data, data };
    expect((await ask()).current.ask.body).toContain(sentence);
  });

  test("doesn't count events from the other choice's answer", async () => {
    mockPreview = { ...mockPreview, isPlaceholderData: true };
    expect((await ask("DELETE")).current.ask.body).toContain("Events with no one else in them are deleted");
  });

  test("stays open while the account is being deleted, whatever is pressed", async () => {
    let finish!: () => void;
    mockDelete.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const result = await ask();
    await act(async () => result.current.ask.onConfirm());
    await act(() => result.current.ask.onClose());
    expect(result.current.ask.visible).toBe(true);
    await act(async () => finish());
    // Gone before the page it stands on is.
    expect(result.current.ask.visible).toBe(false);
  });

  test("stays after a failure, to try again", async () => {
    mockDelete.mockRejectedValueOnce(failedPartWay());
    const result = await ask();
    await act(async () => result.current.ask.onConfirm());
    expect(result.current.ask.visible).toBe(true);
    await act(async () => result.current.ask.onConfirm());
    expect(mockDelete.mock.calls).toEqual([["KEEP"], ["KEEP"]]);
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  test.each(["UNAUTHORIZED", "ACCOUNT_DELETION_IN_PROGRESS"])("closes when the session ends (%s)", async (code) => {
    mockDelete.mockRejectedValueOnce(refusedWith(code));
    const result = await ask();
    await act(async () => result.current.ask.onConfirm());
    expect(result.current.ask.visible).toBe(false);
  });
});

describe("once a deletion may have started", () => {
  const failWith = async (error: unknown) => {
    mockDelete.mockRejectedValueOnce(error);
    const view = await render();
    await act(() => view.result.current.onChoosePhotos("DELETE"));
    await act(async () => view.result.current.ask.onConfirm());
    return view;
  };

  test.each([
    ["failed part way", failedPartWay()],
    ["the answer was lost", lostAnswer()],
  ])("%s: the photos choice stays, also after coming back, and the last page says that one", async (_case, error) => {
    const first = await failWith(error);
    expect(first.result.current.choiceFixed).toBe(true);
    await act(() => first.result.current.onChoosePhotos("KEEP"));
    expect(first.result.current.photos).toBe("DELETE");
    await first.unmount();

    const { result } = await render();
    expect(result.current).toMatchObject({ photos: "DELETE", choiceFixed: true });
    await act(() => result.current.onChoosePhotos("KEEP"));
    await act(async () => result.current.ask.onConfirm());
    expect(mockDelete.mock.calls).toEqual([["DELETE"], ["DELETE"]]);
    expect(mockLogout).toHaveBeenCalledWith("/account-deleted?photos=DELETE", "accountDeleted");
  });

  test("the next account on this phone chooses for itself", async () => {
    const { unmount } = await failWith(failedPartWay());
    await unmount();
    runAccountCleared("signedOut");
    expect((await render()).result.current).toMatchObject({ photos: null, choiceFixed: false });
  });

  test.each([
    [
      503,
      "ACCOUNT_DELETION_UNAVAILABLE",
      "Can’t delete your account right now",
      "Deleting accounts isn't working right now. Nothing was deleted. Try again later.",
    ],
    [429, "RATE_LIMIT_EXCEEDED", "Couldn’t delete your account", "That was a lot at once. Try again in a minute."],
  ])("not when the API refused before starting (%s): the choice stays open", async (status, code, title, body) => {
    const { result } = await failWith(toApiError({ response: { status, data: { code } } }));
    expect(alert).toHaveBeenCalledWith(title, body);
    expect(result.current.choiceFixed).toBe(false);
    await act(() => result.current.onChoosePhotos("KEEP"));
    expect(result.current.photos).toBe("KEEP");
  });

  test("a refusal after it leaves the first choice in place", async () => {
    const { result } = await failWith(lostAnswer());
    mockDelete.mockRejectedValueOnce(toApiError({ response: { status: 429, data: { code: "RATE_LIMIT_EXCEEDED" } } }));
    await act(async () => result.current.ask.onConfirm());
    expect(result.current).toMatchObject({ photos: "DELETE", choiceFixed: true });
  });

  test("deletion being unavailable after it doesn't say that nothing was deleted", async () => {
    const { result } = await failWith(lostAnswer());
    mockDelete.mockRejectedValueOnce(
      toApiError({ response: { status: 503, data: { code: "ACCOUNT_DELETION_UNAVAILABLE" } } }),
    );
    await act(async () => result.current.ask.onConfirm());
    expect(alert).toHaveBeenLastCalledWith(
      "Can’t delete your account right now",
      "Deleting accounts isn’t working right now. Try again later.",
    );
    expect(result.current).toMatchObject({ photos: "DELETE", choiceFixed: true });
  });

  test("also when the phone thought it was offline: the request may have gone out", async () => {
    onlineManager.setOnline(false);
    const { result } = await failWith(lostAnswer());
    expect(result.current.choiceFixed).toBe(true);
  });

  test("an answer that comes after the account was cleared doesn't reach the next account", async () => {
    const { result, unmount } = await failWith(lostAnswer());
    let refuse!: (reason: unknown) => void;
    mockDelete.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    await act(async () => result.current.ask.onConfirm());
    await unmount();
    runAccountCleared("signedOut");
    await act(async () =>
      refuse(toApiError({ response: { status: 503, data: { code: "ACCOUNT_DELETION_UNAVAILABLE" } } })),
    );
    expect((await render()).result.current).toMatchObject({ photos: null, choiceFixed: false });
  });

  test("a deletion this phone doesn't know about: the last page names no choice", async () => {
    await failWith(refusedWith("ACCOUNT_DELETED"));
    expect(mockLogout).toHaveBeenCalledWith("/account-deleted", "accountDeleted");
  });
});
