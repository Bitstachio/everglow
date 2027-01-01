import { act, renderHook } from "@testing-library/react-native";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { onNotificationPermissionGranted } from "../lib/notification-permission";
import { mayOfferNotes, rememberNotNow } from "../lib/notes-offer";
import { useNotificationsRow } from "./use-notifications-row";

type Answer = { granted: boolean; status: string; canAskAgain: boolean };
const ALLOWED: Answer = { granted: true, status: "granted", canAskAgain: true };
const NOT_ASKED: Answer = { granted: false, status: "undetermined", canAskAgain: true };
const REFUSED: Answer = { granted: false, status: "denied", canAskAgain: false };
/** Android after one no, or after they were turned off in its settings. */
const REFUSED_ONCE: Answer = { granted: false, status: "denied", canAskAgain: true };

/** What the phone says now. */
let mockPhone: Answer;
const mockRead = jest.fn(() => Promise.resolve(mockPhone));
const mockAsk = jest.fn<Promise<Answer>, []>();
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: () => mockRead(),
  requestPermissionsAsync: () => mockAsk(),
  setNotificationChannelAsync: jest.fn(),
  deleteNotificationChannelAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  PermissionStatus: { DENIED: "denied", GRANTED: "granted", UNDETERMINED: "undetermined" },
}));
jest.mock("expo-device", () => ({ isDevice: true }));
jest.mock("expo-constants", () => ({ __esModule: true, default: {} }));
jest.mock("expo", () => ({ requireNativeModule: jest.fn() }));
const mockOpenSettings = jest.fn(() => Promise.resolve());
jest.mock("../lib/notification-settings", () => ({ openNotificationSettings: () => mockOpenSettings() }));
const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: jest.fn().mockImplementation((_directory: string, name: string) => ({
    exists: mockFiles.has(name),
    textSync: () => mockFiles.get(name),
    write: (text: string) => mockFiles.set(name, text),
  })),
}));

let changeAppState: (state: AppStateStatus) => void;
const removeListener = jest.fn();
const registered = jest.fn();

/** The person answers the phone's question. */
const answers = (answer: Answer) =>
  mockAsk.mockImplementation(async () => {
    mockPhone = answer;
    return answer;
  });
const renderRow = async () => (await renderHook(() => useNotificationsRow())).result;
const press = (row: { current: ReturnType<typeof useNotificationsRow> }) => act(async () => row.current.onPress());
const comeBack = () =>
  act(async () => {
    changeAppState("background");
    changeAppState("active");
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.clear();
  mockPhone = NOT_ASKED;
  mockRead.mockImplementation(() => Promise.resolve(mockPhone));
  answers(ALLOWED);
  jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    changeAppState = listener as typeof changeAppState;
    return { remove: removeListener } as never;
  });
});
afterEach(() => jest.restoreAllMocks());

test.each([
  ["allowed, also on Android 12 without a question", ALLOWED, true],
  ["never asked", NOT_ASKED, false],
  ["refused", REFUSED, false],
])("reads the phone: %s", async (_label, answer, isOn) => {
  mockPhone = answer;
  const row = await renderRow();
  expect(row.current.isOn).toBe(isOn);
  expect(mockAsk).not.toHaveBeenCalled();
});

test("knows nothing until the phone has answered, or when it can't", async () => {
  let answer: (value: Answer) => void = () => undefined;
  mockRead.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const row = await renderRow();
  expect(row.current.isOn).toBeUndefined();
  await act(async () => answer(ALLOWED));
  expect(row.current.isOn).toBe(true);

  mockRead.mockRejectedValue(new Error("no answer"));
  await comeBack();
  expect(row.current.isOn).toBeUndefined();
  await press(row);
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
});

test("a tap asks a phone that was never asked, and a yes registers it", async () => {
  const off = onNotificationPermissionGranted(registered);
  const row = await renderRow();
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(1);
  expect(row.current.isOn).toBe(true);
  expect(registered).toHaveBeenCalledTimes(1);
  expect(mockOpenSettings).not.toHaveBeenCalled();
  off();
});

test("a no leaves it off without opening the settings, and the next tap opens them", async () => {
  answers(REFUSED);
  const row = await renderRow();
  await press(row);
  expect(row.current.isOn).toBe(false);
  expect(mockOpenSettings).not.toHaveBeenCalled();
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(1);
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
});

test("Android asks a second time after one no", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  mockPhone = REFUSED_ONCE;
  const row = await renderRow();
  expect(row.current.isOn).toBe(false);
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(1);
  expect(row.current.isOn).toBe(true);
});

test("a tap while they are on opens the settings, and what changed there shows on return", async () => {
  mockPhone = ALLOWED;
  const row = await renderRow();
  await press(row);
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
  expect(mockAsk).not.toHaveBeenCalled();
  mockPhone = REFUSED;
  await comeBack();
  expect(row.current.isOn).toBe(false);
  mockPhone = ALLOWED;
  await comeBack();
  expect(row.current.isOn).toBe(true);
});

test("an older answer that comes late doesn't replace the newest", async () => {
  mockPhone = ALLOWED;
  const row = await renderRow();
  let late: (value: Answer) => void = () => undefined;
  mockRead.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
  await comeBack();
  mockPhone = REFUSED;
  await comeBack();
  await act(async () => late(ALLOWED));
  expect(row.current.isOn).toBe(false);
});

test("two quick taps ask once, and open the settings once", async () => {
  const row = await renderRow();
  await act(async () => {
    row.current.onPress();
    row.current.onPress();
  });
  expect(mockAsk).toHaveBeenCalledTimes(1);
  expect(mockOpenSettings).not.toHaveBeenCalled();
  await act(async () => {
    row.current.onPress();
    row.current.onPress();
  });
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
});

test("a question that fails opens the settings instead, and may be asked again", async () => {
  mockAsk.mockRejectedValue(new Error("no activity"));
  const row = await renderRow();
  await press(row);
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
  expect(row.current.isOn).toBe(false);
  expect(mayOfferNotes()).toBe(true);
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(2);
});

test("works after Not now, and once it has asked the question after joining doesn't come any more", async () => {
  // An iPhone says itself that it has asked.
  jest.replaceProperty(Platform, "OS", "android");
  rememberNotNow(new Date("2020-01-01"));
  expect(mayOfferNotes()).toBe(true);
  const row = await renderRow();
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(1);
  expect(mayOfferNotes()).toBe(false);

  mockFiles.clear();
  rememberNotNow();
  mockPhone = NOT_ASKED;
  await press(row);
  expect(mockAsk).toHaveBeenCalledTimes(2);
});

test("stops listening when the page is gone", async () => {
  const { unmount } = await renderHook(() => useNotificationsRow());
  await unmount();
  expect(removeListener).toHaveBeenCalledTimes(1);
});
