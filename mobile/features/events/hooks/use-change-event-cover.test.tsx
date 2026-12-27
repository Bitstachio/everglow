import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { runAccountCleared } from "@/lib/account-cleared";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { useChangeEventCover } from "./use-change-event-cover";

const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const renderCover = (eventId: string, hasCover: boolean) =>
  renderHook(() => useChangeEventCover(eventId, "Lake weekend", hasCover), { wrapper });

let mockLeftHomesList = false;
const mockSetCover = jest.fn();
const mockRemoveCover = jest.fn();
const mockRequestCamera = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockLaunchCamera = jest.fn();

jest.mock("../api/mutations", () => ({
  useEventCoverChange: () => null,
  useSetEventCoverMutation: () => ({ mutateAsync: mockSetCover, isPending: false }),
  useRemoveEventCoverMutation: () => ({ mutateAsync: mockRemoveCover, isPending: false }),
}));
jest.mock("../api/queries", () => ({ useLeftHomesList: () => () => mockLeftHomesList }));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => mockRequestCamera(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
  launchCameraAsync: (...args: unknown[]) => mockLaunchCamera(...args),
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const heicAsset = { uri: "file://IMG_0001.HEIC", width: 4032, height: 3024, mimeType: "image/heic" };
const picked = { uri: heicAsset.uri, width: heicAsset.width, height: heicAsset.height };
const frame = { originX: 0, originY: 378, width: 4032, height: 2268 };

const menuButtons = async (hook: { current: ReturnType<typeof useChangeEventCover> }) => {
  alert.mockClear();
  await act(async () => {
    hook.current.handleChangeCover();
  });
  return alert.mock.calls[0][2] as AlertButton[];
};

/** Opens the cover menu and presses one of its buttons. */
const choose = async (hook: { current: ReturnType<typeof useChangeEventCover> }, text: string) => {
  const buttons = await menuButtons(hook);
  const button = buttons.find((candidate) => candidate.text === text);
  if (!button) throw new Error(`No "${text}" button in ${buttons.map((b) => b.text).join(", ")}`);
  alert.mockClear();
  await act(async () => {
    await button.onPress?.();
  });
};

/** Uses the photo in the cover crop as framed. */
const useFrame = async (hook: { current: ReturnType<typeof useChangeEventCover> }) => {
  await act(async () => hook.current.coverCrop.onUse(frame));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLeftHomesList = false;
  mockRequestCamera.mockResolvedValue({ granted: true });
  mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockSetCover.mockResolvedValue({});
  mockRemoveCover.mockResolvedValue(undefined);
});

test("frames a library photo at 16:9 and uploads it with that frame", async () => {
  const { result } = await renderCover("event-1", false);

  await choose(result, "Choose from Photos");
  // iOS's editor only crops square, so the picker leaves the photo whole for the cover crop.
  expect(mockLaunchLibrary).toHaveBeenCalledWith(expect.not.objectContaining({ allowsEditing: true }));
  expect(result.current.coverCrop.photo).toEqual(picked);
  expect(mockSetCover).not.toHaveBeenCalled();

  await useFrame(result);
  expect(result.current.coverCrop.photo).toBeNull();
  expect(mockSetCover).toHaveBeenCalledWith({ photo: picked, crop: frame });
  expect(alert).not.toHaveBeenCalled();
});

test("uploads nothing when the crop is cancelled", async () => {
  const { result } = await renderCover("event-1", false);

  await choose(result, "Choose from Photos");
  await act(async () => result.current.coverCrop.onCancel());

  expect(result.current.coverCrop.photo).toBeNull();
  expect(mockSetCover).not.toHaveBeenCalled();
});

test("offers to remove the cover only when the event has one", async () => {
  const withoutCover = await renderCover("event-1", false);
  expect((await menuButtons(withoutCover.result)).map((b) => b.text)).not.toContain("Remove the cover");

  const withCover = await renderCover("event-1", true);
  await choose(withCover.result, "Remove the cover");
  expect(mockRemoveCover).toHaveBeenCalled();
});

test("asks for camera permission and stops when it is denied", async () => {
  mockRequestCamera.mockResolvedValue({ granted: false });
  const { result } = await renderCover("event-1", false);

  await choose(result, "Take a photo");

  expect(mockLaunchCamera).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith("No access to the camera", expect.stringContaining("camera"), expect.any(Array));
});

test("explains a conflict with another change, without saying who made it", async () => {
  mockSetCover.mockRejectedValue(
    toApiError({ response: { status: 409, data: { message: "unused", code: "COVER_CHANGED_CONCURRENTLY" } } }),
  );
  const { result } = await renderCover("event-1", false);

  await choose(result, "Choose from Photos");
  await useFrame(result);

  expect(alert).toHaveBeenCalledWith(
    "Couldn’t change the cover",
    "The cover was changed at the same time. Please try again.",
  );
});

test("backs off for Retry-After after a 429", async () => {
  mockSetCover.mockRejectedValue(
    createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 30 }),
  );
  const { result } = await renderCover("event-1", false);

  await choose(result, "Choose from Photos");
  await useFrame(result);
  expect(alert).toHaveBeenCalledWith("Too many cover changes", "Try again in 30 seconds.");

  mockLaunchLibrary.mockClear();
  await choose(result, "Choose from Photos");
  expect(mockLaunchLibrary).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith("Too many cover changes", expect.stringMatching(/^Try again in \d+ seconds\.$/));
});

describe("no answer: the change may have been made", () => {
  const body = "Check your connection, then look at the cover again.";

  test.each([
    ["no answer", createConnectionError(new Error("timeout"))],
    ["a gateway timeout", createApiError("gateway", { status: 504 })],
  ])("%s says so in settings, for a change and a removal", async (_case, error) => {
    mockSetCover.mockRejectedValue(error);
    mockRemoveCover.mockRejectedValue(error);
    const { result } = await renderCover("event-1", true);
    await choose(result, "Choose from Photos");
    await useFrame(result);
    expect(alert.mock.calls).toEqual([["We couldn’t confirm the cover was changed", body]]);
    await choose(result, "Remove the cover");
    expect(alert.mock.calls).toEqual([["We couldn’t confirm the cover was removed", body]]);
  });

  test("after settings were left it names the event", async () => {
    let fail!: (reason: Error) => void;
    mockSetCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { result, unmount } = await renderCover("event-1", false);
    await choose(result, "Choose from Photos");
    await useFrame(result);
    await unmount();
    await act(async () => fail(createConnectionError(new Error("timeout"))));
    expect(alert.mock.calls).toEqual([["We couldn’t confirm the cover of Lake weekend was changed", body]]);
  });
});

describe("after settings were left", () => {
  /** Starts an upload, leaves settings, and hands back how it fails. */
  const leaveWhileUploading = async () => {
    let fail!: (reason: Error) => void;
    mockSetCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { result, unmount } = await renderCover("event-1", false);
    await choose(result, "Choose from Photos");
    await act(async () => result.current.coverCrop.onUse(frame));
    await unmount();
    return (error: Error) => act(async () => fail(error));
  };

  test.each([
    ["the server fails", createApiError("down", { status: 500 }), "Something went wrong. Try again."],
    [
      "there were too many requests",
      createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED" }),
      "Too many requests. Try again later.",
    ],
    [
      "photo storage refuses it",
      createApiError("Something went wrong. Try again.", { status: 403 }),
      "Something went wrong. Try again.",
    ],
    [
      "they are no longer an organizer, which closes settings by itself",
      createApiError("no longer an organizer", { status: 403, code: "ORGANIZER_ONLY" }),
      "Only organizers can do that.",
    ],
  ])("one message names the event when %s", async (_case, error, body) => {
    const fail = await leaveWhileUploading();
    // Back in settings by then: still the one message.
    await renderCover("event-1", false);
    await fail(error);
    expect(alert.mock.calls).toEqual([["Couldn’t change the cover of Lake weekend", body]]);
  });

  test("a removal that failed says so too", async () => {
    let fail!: (reason: Error) => void;
    mockRemoveCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { result, unmount } = await renderCover("event-1", true);
    const remove = (await menuButtons(result)).find(({ text }) => text === "Remove the cover");
    alert.mockClear();
    await act(async () => void remove?.onPress?.());
    await unmount();
    await act(async () => fail(createApiError("down", { status: 500 })));
    expect(alert.mock.calls).toEqual([
      ["Couldn’t remove the cover of Lake weekend", "Something went wrong. Try again."],
    ]);
  });

  test.each(["signedOut", "sessionExpired"] as const)(
    "nothing once the account is off this phone (%s)",
    async (reason) => {
      const fail = await leaveWhileUploading();
      runAccountCleared(reason);
      await fail(createApiError("down", { status: 500 }));
      expect(alert).not.toHaveBeenCalled();
    },
  );

  test.each([
    [403, "FORBIDDEN"],
    [403, "ACCOUNT_SUSPENDED"],
    [401, "ACCOUNT_DELETION_IN_PROGRESS"],
    [401, "ACCOUNT_DELETED"],
    [404, "NOT_FOUND"],
    [401, "UNAUTHORIZED"],
  ])("nothing for an event they can't open any more (%s %s)", async (status, code) => {
    const fail = await leaveWhileUploading();
    await fail(createApiError("no", { status, code }));
    expect(alert).not.toHaveBeenCalled();
  });

  test("nothing for an event they left or deleted meanwhile, whatever the failure", async () => {
    const fail = await leaveWhileUploading();
    mockLeftHomesList = true;
    await fail(createApiError("down", { status: 500 }));
    expect(alert).not.toHaveBeenCalled();
  });
});
