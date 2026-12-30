import { I18nProvider } from "@/providers/i18n-provider";
import { getErrorMessage } from "@/lib/api/errors";
import { PhotoMenuSheet } from "@/components/photo-menu-sheet";
import { pressInPhotoMenu } from "@/testing/photo-menu";
import { renderWithI18n } from "@/testing/render";
import { act, renderHook, screen, userEvent, within } from "@testing-library/react-native";
import { Alert, Button, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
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

const phone = { OS: Platform.OS, Version: Platform.Version as number };
afterEach(() => {
  jest.replaceProperty(Platform, "OS", phone.OS);
  jest.spyOn(Platform, "Version", "get").mockReturnValue(phone.Version);
});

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

/** What the library throws on Android when it is refused what its camera needs. */
const refusal = () => Object.assign(new Error("User rejected permissions"), { code: "ERR_USER_REJECTED_PERMISSIONS" });

const onAndroid = (version: number) => {
  jest.replaceProperty(Platform, "OS", "android");
  jest.spyOn(Platform, "Version", "get").mockReturnValue(version);
};

test("an Android 9 that refuses storage says how to allow it, and takes no photo", async () => {
  onAndroid(28);
  mockLaunchCamera.mockRejectedValue(refusal());
  const { result } = await render();
  await expect(result.current.pick("camera")).resolves.toBeNull();
  expect(alert.mock.calls).toEqual([
    ["No access to storage", "Allow storage access in Settings to take a photo.", expect.any(Array)],
  ]);
});

test("storage isn't blamed for another failure, nor on an Android that doesn't ask for it", async () => {
  onAndroid(28);
  mockLaunchCamera.mockRejectedValue(new Error("No camera app"));
  const { result } = await render();
  await expect(result.current.pick("camera")).rejects.toThrow("No camera app");

  onAndroid(29);
  mockLaunchCamera.mockRejectedValue(refusal());
  await expect(result.current.pick("camera")).rejects.toThrow("User rejected permissions");
  expect(alert).not.toHaveBeenCalled();
});

test("a second pick does nothing while one is running, and works again after it", async () => {
  let refuse = (_: { granted: boolean }) => {};
  mockRequestCamera.mockReturnValueOnce(new Promise((resolve) => (refuse = resolve)));
  const { result } = await render();
  const first = result.current.pick("camera");
  await expect(result.current.pick("camera")).resolves.toBeNull();
  await expect(result.current.pick("library")).resolves.toBeNull();
  expect(mockLaunchLibrary).not.toHaveBeenCalled();
  refuse({ granted: false });
  await expect(first).resolves.toBeNull();
  expect(mockRequestCamera).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledTimes(1);

  mockLaunchLibrary.mockRejectedValueOnce(new Error("Failed"));
  await expect(result.current.pick("library")).rejects.toThrow();
  await expect(result.current.pick("library")).resolves.toEqual(expect.objectContaining({ uri: asset.uri }));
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

const PHONE = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

/** The menu on its own, as each of its three screens draws it. */
const renderMenu = async (request: Parameters<ReturnType<typeof usePickPhoto>["openMenu"]>[0]) => {
  const Menu = () => {
    const { openMenu, menu } = usePickPhoto();
    return (
      <>
        <Button title="Open" onPress={() => openMenu(request)} />
        <PhotoMenuSheet {...menu} />
      </>
    );
  };
  await renderWithI18n(
    <SafeAreaProvider initialMetrics={PHONE}>
      <Menu />
    </SafeAreaProvider>,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Open" }));
};
const rows = () =>
  within(screen.getByTestId("photo-menu"))
    .getAllByRole("button")
    .map(({ props }) => props.accessibilityLabel);

test("the menu has the same options everywhere, and Remove only when given", async () => {
  await renderMenu({ title: "Cover", onPick: jest.fn() });
  expect(screen.getByLabelText("Cover")).toBeOnTheScreen();
  // The first two close the sheet: the dimmed page and the grabber.
  expect(rows()).toEqual(["Dismiss", "Dismiss", "Take a photo", "Choose from Photos"]);
  await screen.unmount();

  await renderMenu({ title: "Cover", onPick: jest.fn(), remove: { label: "Remove", onPress: jest.fn() } });
  expect(rows()).toEqual(["Dismiss", "Dismiss", "Take a photo", "Choose from Photos", "Remove"]);
  expect(screen.getByText("Remove")).toHaveProp("className", expect.stringContaining("text-pencil"));
  expect(screen.getByText("Take a photo")).toHaveProp("className", expect.not.stringContaining("text-pencil"));
  expect(alert).not.toHaveBeenCalled();
});

test.each([
  ["Take a photo", "camera"],
  ["Choose from Photos", "library"],
])("%s opens nothing until the sheet has gone", async (label, source) => {
  const onPick = jest.fn();
  await renderMenu({ title: "Cover", onPick });
  const { onDismiss } = screen.getByTestId("photo-menu").props as { onDismiss: () => void };
  await userEvent.setup().press(screen.getByRole("button", { name: label }));
  expect(onPick).not.toHaveBeenCalled();
  await act(async () => onDismiss());
  expect(onPick.mock.calls).toEqual([[source]]);
});

test("closing the menu does nothing", async () => {
  const onPick = jest.fn();
  await renderMenu({ title: "Cover", onPick });
  const { onDismiss } = screen.getByTestId("photo-menu").props as { onDismiss: () => void };
  await userEvent.setup().press(screen.getAllByRole("button", { name: "Dismiss" })[0]);
  await act(async () => onDismiss());
  expect(onPick).not.toHaveBeenCalled();
});

test("a photo that isn't saved yet is removed at once, a saved one after a question", async () => {
  const unsaved = jest.fn();
  await renderMenu({ title: "Cover", onPick: jest.fn(), remove: { label: "Remove", onPress: unsaved } });
  await pressInPhotoMenu("Remove");
  expect(unsaved).toHaveBeenCalledTimes(1);
  await screen.unmount();

  const saved = jest.fn();
  const question = { title: "Remove the cover?", body: "For everyone." };
  await renderMenu({ title: "Cover", onPick: jest.fn(), remove: { label: "Remove", question, onPress: saved } });
  const user = userEvent.setup();
  const { onDismiss } = screen.getByTestId("photo-menu").props as { onDismiss: () => void };
  await user.press(screen.getByRole("button", { name: "Remove" }));
  expect(screen.getByRole("header", { name: "Remove the cover?" })).toBeOnTheScreen();
  expect(saved).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: "Remove" }));
  await act(async () => onDismiss());
  expect(saved).toHaveBeenCalledTimes(1);
});
