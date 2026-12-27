import { act, renderHook } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { I18nProvider } from "@/providers/i18n-provider";
import { useChangeAvatar } from "./use-change-avatar";

const mockSetAvatar = jest.fn();
const mockRemoveAvatar = jest.fn();
let mockChanging = false;
const mockRequestCamera = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockLaunchCamera = jest.fn();
let mockAvatarUrl: string | null = null;

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1", details: { name: "Ada", avatarUrl: mockAvatarUrl } } }),
}));
jest.mock("../api/mutations", () => ({
  useSetAvatarMutation: () => ({ mutateAsync: mockSetAvatar }),
  useRemoveAvatarMutation: () => ({ mutateAsync: mockRemoveAvatar }),
  useIsChangingAvatar: () => mockChanging,
}));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => mockRequestCamera(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
  launchCameraAsync: (...args: unknown[]) => mockLaunchCamera(...args),
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

const heicAsset = { uri: "file://IMG_0001.HEIC", width: 3024, height: 4032, mimeType: "image/heic" };
const picked = { uri: "file://IMG_0001.HEIC", width: 3024, height: 4032 };
const square = { originX: 0, originY: 504, width: 3024, height: 3024 };

/** Opens the photo menu and presses one of its buttons. */
const choose = async (hook: { current: ReturnType<typeof useChangeAvatar> }, text: string) => {
  alert.mockClear();
  await act(async () => {
    hook.current.handleChangeAvatar();
  });
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  const button = buttons.find((candidate) => candidate.text === text);
  if (!button) throw new Error(`No "${text}" button in ${buttons.map((b) => b.text).join(", ")}`);
  alert.mockClear();
  await act(async () => {
    await button.onPress?.();
  });
};

/** Frames the picked photo in the crop and presses Use. */
const use = async (hook: { current: ReturnType<typeof useChangeAvatar> }) => {
  await act(async () => {
    hook.current.avatarCrop.onUse(square);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAvatarUrl = null;
  mockRequestCamera.mockResolvedValue({ granted: true });
  mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [heicAsset] });
  mockChanging = false;
  mockSetAvatar.mockResolvedValue({});
  mockRemoveAvatar.mockResolvedValue(undefined);
});

test("a HEIC photo from the library is framed in the round crop, then cropped, converted and uploaded", async () => {
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");

  // No system editor: the app's crop frames it.
  expect(mockLaunchLibrary).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
  expect(result.current.avatarCrop.photo).toEqual(picked);
  expect(mockSetAvatar).not.toHaveBeenCalled();

  await use(result);
  expect(result.current.avatarCrop.photo).toBeNull();
  expect(mockSetAvatar).toHaveBeenCalledWith({ photo: picked, crop: square });
  expect(alert).not.toHaveBeenCalled();
});

test("Cancel on the crop uploads nothing", async () => {
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  await act(async () => result.current.avatarCrop.onCancel());
  expect(result.current.avatarCrop.photo).toBeNull();
  expect(mockSetAvatar).not.toHaveBeenCalled();
});

test("a photo can be taken with the camera", async () => {
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Take a photo");
  expect(mockLaunchCamera).toHaveBeenCalled();
  await use(result);
  expect(mockSetAvatar).toHaveBeenCalledWith({ photo: picked, crop: square });
});

test("stops when permission is denied", async () => {
  mockRequestCamera.mockResolvedValue({ granted: false });
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Take a photo");
  expect(mockLaunchCamera).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(
    "No access to the camera",
    "Allow camera access in Settings to take a photo.",
    expect.any(Array),
  );
  expect(result.current.avatarCrop.photo).toBeNull();
});

test("does nothing when the picker is cancelled", async () => {
  mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: null });
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  expect(result.current.avatarCrop.photo).toBeNull();
  expect(mockSetAvatar).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
});

test("a second change can't start while the first, from before the page was left, still runs", async () => {
  mockChanging = true;
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  expect(result.current.isUpdatingAvatar).toBe(true);
  await act(async () => result.current.handleChangeAvatar());
  expect(alert).not.toHaveBeenCalled();
});

test("offers removal only when an avatar is set", async () => {
  const { result, rerender } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await act(async () => result.current.handleChangeAvatar());
  expect((alert.mock.calls[0][2] as AlertButton[]).map((button) => button.text)).not.toContain("Remove the photo");

  mockAvatarUrl = "https://bucket.example.com/avatars/user-1/a?sig=a";
  await rerender({});
  await choose(result, "Remove the photo");
  expect(mockRemoveAvatar).toHaveBeenCalledTimes(1);
});

test("explains a conflict with another device", async () => {
  mockSetAvatar.mockRejectedValue(
    createApiError("Your photo was changed on another device. Please try again.", {
      status: 409,
      code: "AVATAR_CHANGED_CONCURRENTLY",
    }),
  );
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  await use(result);
  expect(alert).toHaveBeenCalledWith("Couldn’t change your photo", expect.stringContaining("another device"));
});

test("a failure with no reason of its own says to try again", async () => {
  mockSetAvatar.mockRejectedValue(new Error("socket hang up"));
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  await use(result);
  expect(alert).toHaveBeenCalledWith("Couldn’t change your photo", "Try again.");
});

test("waits out Retry-After before asking the API again", async () => {
  mockSetAvatar.mockRejectedValue(
    createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 30 }),
  );
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  await use(result);
  expect(alert).toHaveBeenCalledWith("Too many photo changes", "Try again in 30 seconds.");

  // While limited, the picker doesn't even open.
  await choose(result, "Choose from Photos");
  expect(mockLaunchLibrary).toHaveBeenCalledTimes(1);
  expect(mockSetAvatar).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith("Too many photo changes", expect.stringMatching(/^Try again in \d+ seconds\.$/));
});

test("a long wait is given in minutes, in the app's words", async () => {
  mockSetAvatar.mockRejectedValue(
    createApiError("slow down", { status: 429, code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 90 }),
  );
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(result, "Choose from Photos");
  await use(result);
  expect(alert).toHaveBeenCalledWith("Too many photo changes", "Try again in 2 minutes.");
});

test("the menu reads in sentence case", async () => {
  mockAvatarUrl = "https://bucket.example.com/avatars/user-1/a?sig=a";
  const { result } = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await act(async () => result.current.handleChangeAvatar());
  expect(alert.mock.calls[0][0]).toBe("Profile photo");
  expect((alert.mock.calls[0][2] as AlertButton[]).map((button) => button.text)).toEqual([
    "Take a photo",
    "Choose from Photos",
    "Remove the photo",
    "Cancel",
  ]);
});

test("after the page was left, one message says an upload or a removal failed", async () => {
  const down = createApiError("down", { status: 500 });
  let fail!: (reason: Error) => void;
  const pending = () => new Promise((_resolve, reject) => (fail = reject));
  mockAvatarUrl = "https://cdn.example.com/avatar.jpg";
  mockSetAvatar.mockImplementation(pending);
  mockRemoveAvatar.mockImplementation(pending);

  const upload = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(upload.result, "Choose from Photos");
  await use(upload.result);
  await upload.unmount();
  await act(async () => fail(down));
  expect(alert.mock.calls).toEqual([["Couldn’t change your photo", "Something went wrong. Try again."]]);

  const removal = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  alert.mockClear();
  await act(async () => removal.result.current.handleChangeAvatar());
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  alert.mockClear();
  await act(async () => void buttons.find(({ text }) => text === "Remove the photo")?.onPress?.());
  await removal.unmount();
  await act(async () => fail(down));
  expect(alert.mock.calls).toEqual([["Couldn’t remove your photo", "Something went wrong. Try again."]]);
});

test("without an answer it says the change isn't confirmed, here and after leaving", async () => {
  const expected = [
    ["We couldn’t confirm your photo was changed", "Check your connection, then look at your photo again."],
  ];
  const noAnswer = createConnectionError(new Error("timeout"));
  mockSetAvatar.mockRejectedValueOnce(noAnswer);
  const here = await renderHook(() => useChangeAvatar(), { wrapper: I18nProvider });
  await choose(here.result, "Choose from Photos");
  await use(here.result);
  expect(alert.mock.calls).toEqual(expected);

  let fail!: (reason: Error) => void;
  mockSetAvatar.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  await choose(here.result, "Choose from Photos");
  await use(here.result);
  await here.unmount();
  await act(async () => fail(noAnswer));
  expect(alert.mock.calls).toEqual(expected);
});
