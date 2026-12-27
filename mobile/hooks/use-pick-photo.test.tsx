import { I18nProvider } from "@/providers/i18n-provider";
import { getErrorMessage } from "@/lib/api/errors";
import { act, renderHook } from "@testing-library/react-native";
import { Alert, Platform, type AlertButton } from "react-native";
import { usePickPhoto } from "./use-pick-photo";

const mockRequestLibrary = jest.fn();
const mockRequestCamera = jest.fn();
const mockLaunchLibrary = jest.fn();
const mockLaunchCamera = jest.fn();
jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: () => mockRequestLibrary(),
  requestCameraPermissionsAsync: () => mockRequestCamera(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
  launchCameraAsync: (...args: unknown[]) => mockLaunchCamera(...args),
}));

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const asset = { uri: "file://IMG_0001.HEIC", width: 4032, height: 3024, mimeType: "image/heic" };

const render = () => renderHook(() => usePickPhoto(), { wrapper: I18nProvider });

beforeEach(() => {
  jest.clearAllMocks();
  mockRequestCamera.mockResolvedValue({ granted: true });
  mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [asset] });
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [asset] });
});

test("returns the picked photo uncropped, for the app's own crop", async () => {
  const { result } = await render();
  await expect(result.current.pick("library")).resolves.toEqual({
    uri: "file://IMG_0001.HEIC",
    width: 4032,
    height: 3024,
  });
  expect(mockLaunchLibrary).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
});

test("the camera is asked for its own permission", async () => {
  const { result } = await render();
  await result.current.pick("camera");
  expect(mockRequestCamera).toHaveBeenCalled();
  expect(mockLaunchCamera).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
});

test("a refused camera says how to allow it, and takes no photo", async () => {
  mockRequestCamera.mockResolvedValue({ granted: false });
  const { result } = await render();
  await expect(result.current.pick("camera")).resolves.toBeNull();
  expect(alert).toHaveBeenCalledWith(
    "No access to the camera",
    "Allow camera access in Settings to take a photo.",
    expect.any(Array),
  );
  expect(mockLaunchCamera).not.toHaveBeenCalled();
});

test("choosing from Photos asks for no access, even when it was refused before", async () => {
  mockRequestLibrary.mockResolvedValue({ granted: false });
  const { result } = await render();
  await expect(result.current.pick("library")).resolves.toEqual(expect.objectContaining({ uri: asset.uri }));
  expect(mockRequestLibrary).not.toHaveBeenCalled();
  expect(mockRequestCamera).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
});

test.each([
  ["ios", "Couldn’t open what you picked. If it’s only in iCloud, check your connection and try again."],
  ["android", "Couldn’t open what you picked. Try again."],
] as const)("a photo the phone can't hand over says so in plain words on %s", async (os, message) => {
  const platform = jest.replaceProperty(Platform, "OS", os);
  mockLaunchLibrary.mockRejectedValue(new Error("Failed to read picked image"));
  const { result } = await render();
  const error = await result.current.pick("library").catch((reason: unknown) => reason);
  expect(getErrorMessage(error, "Try again.")).toBe(message);
  platform.restore();
});

test("a cancelled picker returns nothing", async () => {
  mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: null });
  const { result } = await render();
  await expect(result.current.pick("library")).resolves.toBeNull();
});

test("the menu has the same options everywhere, and Remove only when given", async () => {
  const { result } = await render();
  const onPick = jest.fn();
  const remove = jest.fn();

  await act(() => result.current.openMenu({ title: "Cover", onPick }));
  expect(alert).toHaveBeenLastCalledWith(
    "Cover",
    undefined,
    [
      expect.objectContaining({ text: "Take a photo" }),
      expect.objectContaining({ text: "Choose from Photos" }),
      expect.objectContaining({ text: "Cancel", style: "cancel" }),
    ],
    { cancelable: true },
  );

  await act(() => result.current.openMenu({ title: "Cover", onPick, remove: { label: "Remove", onPress: remove } }));
  const buttons = alert.mock.lastCall?.[2] as AlertButton[];
  expect(buttons.map((button) => button.text)).toEqual(["Take a photo", "Choose from Photos", "Remove", "Cancel"]);
  // Android leaves out the fourth button, Cancel, so back and a tap outside have to close the menu.
  expect(alert.mock.lastCall?.[3]).toEqual({ cancelable: true });

  buttons[0].onPress?.();
  buttons[1].onPress?.();
  buttons[2].onPress?.();
  expect(onPick.mock.calls).toEqual([["camera"], ["library"]]);
  expect(remove).toHaveBeenCalledTimes(1);
});
