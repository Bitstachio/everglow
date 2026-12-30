import { Linking, Platform } from "react-native";
import { openNotificationSettings } from "./notification-settings";

jest.mock("expo-application", () => ({ applicationId: "com.example.app" }));

const sendIntent = jest.spyOn(Linking, "sendIntent");
const openSettings = jest.spyOn(Linking, "openSettings");

beforeEach(() => {
  sendIntent.mockReset().mockResolvedValue(undefined);
  openSettings.mockReset().mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test("an iPhone opens Everglow's page", async () => {
  jest.replaceProperty(Platform, "OS", "ios");
  await openNotificationSettings();
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(sendIntent).not.toHaveBeenCalled();
});

test("Android opens the app's notifications", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  await openNotificationSettings();
  expect(sendIntent).toHaveBeenCalledWith("android.settings.APP_NOTIFICATION_SETTINGS", [
    { key: "android.provider.extra.APP_PACKAGE", value: "com.example.app" },
  ]);
  expect(openSettings).not.toHaveBeenCalled();
});

test("Android without that page opens the app's page, and nothing is thrown when that fails too", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  sendIntent.mockRejectedValue(new Error("Could not launch Intent"));
  openSettings.mockRejectedValue(new Error("Could not open the Settings"));
  await openNotificationSettings();
  expect(openSettings).toHaveBeenCalledTimes(1);
});
