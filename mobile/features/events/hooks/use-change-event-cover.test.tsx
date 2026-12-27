import { createApiError, toApiError } from "@/lib/api/errors";
import { I18nProvider } from "@/providers/i18n-provider";
import { act, renderHook } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { useChangeEventCover } from "./use-change-event-cover";

const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const renderCover = (eventId: string, hasCover: boolean) =>
  renderHook(() => useChangeEventCover(eventId, hasCover), { wrapper });

const mockSetCover = jest.fn();
const mockRemoveCover = jest.fn();
const mockPrepare = jest.fn();
const mockRequestCamera = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockLaunchCamera = jest.fn();

jest.mock("../api/mutations", () => ({
  useSetEventCoverMutation: () => ({ mutateAsync: mockSetCover, isPending: false }),
  useRemoveEventCoverMutation: () => ({ mutateAsync: mockRemoveCover, isPending: false }),
}));
jest.mock("../lib/cover-image", () => ({
  prepareCoverImage: (...args: unknown[]) => mockPrepare(...args),
}));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => mockRequestCamera(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
  launchCameraAsync: (...args: unknown[]) => mockLaunchCamera(...args),
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const heicAsset = { uri: "file://IMG_0001.HEIC", width: 4032, height: 3024, mimeType: "image/heic" };
const prepared = { uri: "file://cover.jpg", contentType: "image/jpeg" };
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
  mockRequestCamera.mockResolvedValue({ granted: true });
  mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockPrepare.mockResolvedValue(prepared);
  mockSetCover.mockResolvedValue({});
  mockRemoveCover.mockResolvedValue(undefined);
});

test("frames a library photo at 16:9, prepares it and uploads the result", async () => {
  const { result } = await renderCover("event-1", false);

  await choose(result, "Choose from Photos");
  // iOS's editor only crops square, so the picker leaves the photo whole for the cover crop.
  expect(mockLaunchLibrary).toHaveBeenCalledWith(expect.not.objectContaining({ allowsEditing: true }));
  expect(result.current.coverCrop.photo).toEqual(picked);
  expect(mockSetCover).not.toHaveBeenCalled();

  await useFrame(result);
  expect(result.current.coverCrop.photo).toBeNull();
  expect(mockPrepare).toHaveBeenCalledWith(picked, frame);
  expect(mockSetCover).toHaveBeenCalledWith(prepared);
  expect(alert).not.toHaveBeenCalled();
});

test("says it is uploading from the moment the photo is used, and then nothing", async () => {
  let prepare!: (image: typeof prepared) => void;
  mockPrepare.mockReturnValue(new Promise((resolve) => (prepare = resolve)));
  let upload!: () => void;
  mockSetCover.mockReturnValue(new Promise<void>((resolve) => (upload = resolve)));
  const { result } = await renderCover("event-1", true);
  await choose(result, "Choose from Photos");
  expect(result.current.busy).toBeNull();

  await useFrame(result);
  expect(result.current.busy).toBe("uploading");
  await act(async () => prepare(prepared));
  expect(result.current.busy).toBe("uploading");
  await act(async () => upload());
  expect(result.current.busy).toBeNull();
});

test("says it is removing, and lets go when that fails", async () => {
  let fail!: (reason: Error) => void;
  mockRemoveCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  const { result } = await renderCover("event-1", true);
  const remove = (await menuButtons(result)).find(({ text }) => text === "Remove the cover");
  await act(async () => void remove?.onPress?.());
  expect(result.current.busy).toBe("removing");
  await act(async () => fail(new Error("Offline")));
  expect(result.current.busy).toBeNull();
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

test.each([
  ["fails", createApiError("down", { status: 500 })],
  ["is turned away for too many requests", createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED" })],
])("says nothing when the upload %s after the screen was left", async (_, error) => {
  let fail!: (reason: Error) => void;
  mockSetCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  const { result, unmount } = await renderCover("event-1", false);
  await choose(result, "Choose from Photos");
  await useFrame(result);
  expect(mockSetCover).toHaveBeenCalledTimes(1);
  await unmount();

  await act(async () => fail(error));

  expect(alert).not.toHaveBeenCalled();
});

test("still explains a lost organizer role, which closes the screen by itself", async () => {
  let fail!: (reason: Error) => void;
  mockSetCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  const { result, unmount } = await renderCover("event-1", false);
  await choose(result, "Choose from Photos");
  await useFrame(result);
  await unmount();

  await act(async () => fail(createApiError("no longer an organizer", { status: 403, code: "ORGANIZER_ONLY" })));

  expect(alert).toHaveBeenCalledTimes(1);
});

test("says nothing when photo storage refuses the upload after the screen was left", async () => {
  let fail!: (reason: Error) => void;
  mockSetCover.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  const { result, unmount } = await renderCover("event-1", false);
  await choose(result, "Choose from Photos");
  await useFrame(result);
  await unmount();

  await act(async () => fail(createApiError("Storage refused", { status: 403 })));

  expect(alert).not.toHaveBeenCalled();
});
