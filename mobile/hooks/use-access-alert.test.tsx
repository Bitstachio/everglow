import { I18nProvider } from "@/providers/i18n-provider";
import { renderHook } from "@testing-library/react-native";
import { Alert, Linking, Platform, type AlertButton } from "react-native";
import { useAccessAlert } from "./use-access-alert";

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);

beforeEach(() => jest.clearAllMocks());

test.each([
  ["camera", "No access to the camera", "Allow camera access in Settings to take a photo."],
  ["storage", "No access to storage", "Allow storage access in Settings to take a photo."],
  ["savePhotos", "No access to Photos", "Allow photo access in Settings to save photos."],
] as const)("a refusal (%s) names what is off, and opens Settings or closes", async (denied, title, message) => {
  const { result } = await renderHook(() => useAccessAlert(), { wrapper: I18nProvider });
  result.current(denied);
  expect(alert).toHaveBeenCalledWith(title, message, [
    expect.objectContaining({ text: "Not now", style: "cancel" }),
    expect.objectContaining({ text: "Open Settings" }),
  ]);

  const [notNow, settings] = alert.mock.lastCall?.[2] as AlertButton[];
  notNow.onPress?.();
  expect(openSettings).not.toHaveBeenCalled();
  settings.onPress?.();
  expect(openSettings).toHaveBeenCalledTimes(1);
});

test("a refused save on Android names storage, as its Settings do", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "android");
  const { result } = await renderHook(() => useAccessAlert(), { wrapper: I18nProvider });
  result.current("savePhotos");
  platform.restore();
  expect(alert).toHaveBeenCalledWith(
    "No access to storage",
    "Allow storage access in Settings to save photos.",
    expect.any(Array),
  );
});
