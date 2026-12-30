import { onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { resetDeviceRegistration, unregisterThisDevice } from "../lib/device-registration";
import { requestNotificationPermission } from "../lib/notification-permission";
import { usePushRegistration } from "./use-push-registration";

type DeviceToken = { type: "ios"; data: string };

const mockTokenListeners = new Set<(token: DeviceToken) => void>();
let mockDeviceToken: DeviceToken = { type: "ios", data: "apns-1" };
let mockPermission = { granted: true, status: "granted" };
let mockAuth: { user: { id: string } | null; isOnboarded: boolean } = { user: { id: "ada" }, isOnboarded: true };

/** What this phone and Expo do with a push: both must be on for one to arrive. */
const mockPhone = { takesPushes: false, expoKnowsIt: false, network: true };

/** Expo's own registration, as the iPhone keeps it: text only. It refuses null, which Android takes. */
const mockSetRegistrationInfo = async (info: unknown) => {
  if (typeof info !== "string") throw new Error("ERR_ARGUMENT_CAST");
  mockPhone.expoKnowsIt = JSON.parse(info).isEnabled === true;
};
jest.mock("expo", () => ({
  requireNativeModule: () => ({ setRegistrationInfoAsync: mockSetRegistrationInfo }),
}));

/** Like the native module: every device-token fetch also reports the token to the listeners, a moment later. */
const mockFetchDeviceToken = jest.fn(() => {
  const token = mockDeviceToken;
  mockPhone.takesPushes = true;
  setTimeout(() => mockTokenListeners.forEach((listener) => listener(token)), 0);
  return Promise.resolve(token);
});

jest.mock("expo-notifications", () => ({
  addPushTokenListener: (listener: (token: DeviceToken) => void) => {
    mockTokenListeners.add(listener);
    return { remove: () => mockTokenListeners.delete(listener) };
  },
  getDevicePushTokenAsync: () => mockFetchDeviceToken(),
  // Without a device token, Expo fetches one itself, which reports it again.
  getExpoPushTokenAsync: async ({ devicePushToken }: { devicePushToken?: DeviceToken }) => {
    const device = devicePushToken ?? (await mockFetchDeviceToken());
    await mockSetRegistrationInfo(JSON.stringify({ isEnabled: true }));
    return { type: "expo", data: `ExponentPushToken[${device.data}]` };
  },
  // As in the installed version: off is null.
  setAutoServerRegistrationEnabledAsync: (enabled: boolean) =>
    mockSetRegistrationInfo(enabled ? JSON.stringify({ isEnabled: true }) : null),
  // As on Android: Google has to hear it.
  unregisterForNotificationsAsync: async () => {
    if (!mockPhone.network) throw new Error("SERVICE_NOT_AVAILABLE");
    mockPhone.takesPushes = false;
  },
  getPermissionsAsync: () => Promise.resolve(mockPermission),
  requestPermissionsAsync: () => {
    mockPermission = { granted: true, status: "granted" };
    return Promise.resolve(mockPermission);
  },
  setNotificationChannelAsync: jest.fn(),
  deleteNotificationChannelAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  PermissionStatus: { DENIED: "denied", GRANTED: "granted", UNDETERMINED: "undetermined" },
}));
jest.mock("expo-device", () => ({ __esModule: true, isDevice: true }));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: "project-1" } } } },
}));
// The real one keeps a handler on the promise it returns, for its queue, which would hide a failure
// the hook doesn't handle. A promise of its own makes that one fail the test.
jest.mock("../lib/device-registration", () => {
  const actual = jest.requireActual<typeof import("../lib/device-registration")>("../lib/device-registration");
  return {
    ...actual,
    registerThisDevice: (...args: Parameters<typeof actual.registerThisDevice>) =>
      actual.registerThisDevice(...args).then((registered) => registered),
  };
});
const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => mockStore.set(key, value),
  deleteItemAsync: (key: string) => Promise.resolve(void mockStore.delete(key)),
}));
let mockTimeZone = "America/Halifax";
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: mockTimeZone }],
}));
jest.mock("@/lib/api/generated", () => ({
  devicesControllerRegister: jest.fn(),
  devicesControllerUnregister: jest.fn(),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: () => mockAuth }));

// Required rather than imported: only the real lib may import the generated client.
const { devicesControllerRegister: register, devicesControllerUnregister: unregister } = jest.requireMock<{
  devicesControllerRegister: jest.Mock;
  devicesControllerUnregister: jest.Mock;
}>("@/lib/api/generated");
const device = jest.requireMock<{ isDevice: boolean }>("expo-device");
const tokensSent = () => register.mock.calls.map(([options]) => options.body.token);

const constants = jest.requireMock<{ default: { expoConfig: { extra: object } } }>("expo-constants").default;

let appStateListener: ((state: AppStateStatus) => void) | null = null;
let appStateSpy: jest.SpyInstance;

/** Many turns of the event loop: enough for a loop to show itself. */
const flush = async (ticks = 50) => {
  for (let tick = 0; tick < ticks; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
};

beforeEach(() => {
  mockStore.clear();
  resetDeviceRegistration("signedOut");
  jest.clearAllMocks();
  Object.assign(mockPhone, { takesPushes: false, expoKnowsIt: false, network: true });
  mockTokenListeners.clear();
  mockDeviceToken = { type: "ios", data: "apns-1" };
  mockPermission = { granted: true, status: "granted" };
  mockTimeZone = "America/Halifax";
  device.isDevice = true;
  mockAuth = { user: { id: "ada" }, isOnboarded: true };
  register.mockResolvedValue({ data: { data: { id: "device-1" } } } as never);
  appStateSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return {
      remove: () => {
        appStateListener = null;
      },
    } as never;
  });
});

afterEach(() => {
  appStateSpy.mockRestore();
});

const renderRegistration = () => renderHook(() => usePushRegistration());

test("registers once at launch, and the token the fetch reports back doesn't register it again", async () => {
  await renderRegistration();
  await flush();

  expect(tokensSent()).toEqual(["ExponentPushToken[apns-1]"]);
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(1);
});

test("a token that keeps being reported never loops", async () => {
  await renderRegistration();
  await flush(5);

  for (let report = 0; report < 20; report += 1) {
    await act(async () => {
      mockTokenListeners.forEach((listener) => listener(mockDeviceToken));
    });
  }
  await flush();

  expect(register).toHaveBeenCalledTimes(1);
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(1);
});

test("a new device token registers once, without fetching it again", async () => {
  await renderRegistration();
  await flush(5);

  mockDeviceToken = { type: "ios", data: "apns-2" };
  await act(async () => {
    mockTokenListeners.forEach((listener) => listener(mockDeviceToken));
  });
  await flush();

  expect(tokensSent()).toEqual(["ExponentPushToken[apns-1]", "ExponentPushToken[apns-2]"]);
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(1);
});

test("registers again for the next account on this phone", async () => {
  const { rerender } = await renderRegistration();
  await flush(5);

  mockAuth = { user: null, isOnboarded: false };
  await rerender({});
  resetDeviceRegistration("signedOut");
  mockAuth = { user: { id: "ben" }, isOnboarded: true };
  await rerender({});
  await flush();

  expect(register).toHaveBeenCalledTimes(2);
});

test("registers nothing before onboarding is done", async () => {
  mockAuth = { user: { id: "ada" }, isOnboarded: false };

  await renderRegistration();
  await flush(5);

  expect(register).not.toHaveBeenCalled();
});

test.each([
  ["notifications are not allowed", () => (mockPermission = { granted: false, status: "denied" })],
  ["the system hasn't asked yet", () => (mockPermission = { granted: false, status: "undetermined" })],
  ["it runs on a simulator", () => (device.isDevice = false)],
])("registers nothing when %s", async (_label, arrange) => {
  arrange();

  await renderRegistration();
  await flush(5);

  expect(mockFetchDeviceToken).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});

test("registers on coming back to the app after notifications were turned on in Settings", async () => {
  mockPermission = { granted: false, status: "denied" };
  await renderRegistration();
  await flush(5);
  expect(register).not.toHaveBeenCalled();

  mockPermission = { granted: true, status: "granted" };
  await act(async () => {
    appStateListener?.("active");
  });
  await flush();

  expect(register).toHaveBeenCalledTimes(1);
});

test("coming back to the app once registered checks nothing again", async () => {
  await renderRegistration();
  await flush(5);

  await act(async () => {
    appStateListener?.("active");
  });
  await flush(5);

  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledTimes(1);
});

test("coming back to the app in another time zone registers the phone there, once", async () => {
  await renderRegistration();
  await flush(5);

  mockTimeZone = "America/Vancouver";
  for (let visit = 0; visit < 2; visit += 1) {
    await act(async () => {
      appStateListener?.("active");
    });
    await flush(5);
  }

  expect(register.mock.calls.map(([options]) => options.body.timezone)).toEqual([
    "America/Halifax",
    "America/Vancouver",
  ]);
});

test("registers as soon as the person allows notifications in the app", async () => {
  mockPermission = { granted: false, status: "undetermined" };
  await renderRegistration();
  await flush(5);

  await act(async () => {
    await requestNotificationPermission();
  });
  await flush();

  expect(register).toHaveBeenCalledTimes(1);
});

describe("an account that leaves without the API hearing of it", () => {
  const SIGNED_OUT = { user: null, isOnboarded: false };
  const getsPushes = () => mockPhone.takesPushes && mockPhone.expoKnowsIt;
  const setNetwork = (online: boolean) => {
    mockPhone.network = online;
    return act(async () => onlineManager.setOnline(online));
  };
  afterEach(() => onlineManager.setOnline(true));

  const leave = async (how: "signs out" | "session ends", rerender: (props: object) => Promise<void>) => {
    if (how === "signs out") {
      unregister.mockRejectedValueOnce(new Error("offline"));
      await unregisterThisDevice().catch(() => undefined);
    }
    resetDeviceRegistration(how === "signs out" ? "signedOut" : "sessionExpired");
    mockAuth = SIGNED_OUT;
    await rerender({});
    await flush(5);
  };

  test.each([
    ["signs out", "ada"],
    ["signs out", "ben"],
    ["session ends", "ada"],
    ["session ends", "ben"],
  ] as const)("%s: no pushes, until %s signs in and gets them without doing anything", async (how, next) => {
    const { rerender } = await renderRegistration();
    await flush(5);
    expect(getsPushes()).toBe(true);

    await leave(how, rerender);
    expect(getsPushes()).toBe(false);
    expect(mockPhone).toMatchObject({ takesPushes: false, expoKnowsIt: false });

    mockAuth = { user: { id: next }, isOnboarded: true };
    await rerender({});
    await flush();
    expect(getsPushes()).toBe(true);
    expect(register).toHaveBeenCalledTimes(2);
  });

  test("a phone that can't do it offline does it when the network is back", async () => {
    const { rerender } = await renderRegistration();
    await flush(5);
    await setNetwork(false);
    await leave("signs out", rerender);
    expect(mockPhone.takesPushes).toBe(true);

    await setNetwork(true);
    await flush(5);
    expect(mockPhone.takesPushes).toBe(false);
  });

  test.each([
    ["the next launch", async () => void (await renderRegistration())],
    ["coming back to the app", () => act(async () => appStateListener?.("active"))],
  ])("or at %s", async (when, happens) => {
    const { rerender, unmount } = await renderRegistration();
    await flush(5);
    mockPhone.network = false;
    await leave("signs out", rerender);
    if (when === "the next launch") await unmount();

    mockPhone.network = true;
    await happens();
    await flush(5);
    expect(mockPhone.takesPushes).toBe(false);
  });

  test("no pushes while the next account can't be registered, and then they come", async () => {
    const { rerender } = await renderRegistration();
    await flush(5);
    await leave("signs out", rerender);

    register.mockRejectedValue(new Error("offline"));
    mockAuth = { user: { id: "ben" }, isOnboarded: true };
    await rerender({});
    await flush(5);
    expect(getsPushes()).toBe(false);
    await act(async () => appStateListener?.("active"));
    await flush();
    expect(getsPushes()).toBe(false);
    // At sign-in and on coming back: a token's own report is no new reason to try.
    expect(tokensSent()).toHaveLength(3);

    register.mockResolvedValue({ data: { data: { id: "device-2" } } } as never);
    await act(async () => appStateListener?.("active"));
    await flush(5);
    expect(getsPushes()).toBe(true);
  });

  test("an app without an Expo project does nothing and says nothing", async () => {
    const { extra } = constants.expoConfig;
    constants.expoConfig.extra = {};
    const logs = (["log", "warn", "error"] as const).map((level) => jest.spyOn(console, level).mockImplementation());
    Object.assign(mockPhone, { takesPushes: true, expoKnowsIt: true });

    const { rerender } = await renderRegistration();
    await flush(5);
    await leave("signs out", rerender);
    await leave("session ends", rerender);

    expect(register).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(mockStore.size).toBe(0);
    // Untouched: neither of the two calls that switch push off was made.
    expect(mockPhone).toMatchObject({ takesPushes: true, expoKnowsIt: true });
    logs.forEach((log) => expect(log).not.toHaveBeenCalled());
    logs.forEach((log) => log.mockRestore());
    constants.expoConfig.extra = extra;
    unregister.mockReset();
  });
});

test("an Android app built without the Firebase file registers nothing and says nothing", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "android");
  const logs = (["log", "warn", "error"] as const).map((level) => jest.spyOn(console, level).mockImplementation());
  // What the phone answers then, to asking for a token and to switching push off.
  const noFirebase = new Error("Unable to get Firebase Messaging instance.");
  for (let time = 0; time < 3; time += 1) mockFetchDeviceToken.mockRejectedValueOnce(noFirebase);
  mockPhone.network = false;

  const { rerender, unmount } = await renderRegistration();
  await flush(5);
  // Once at launch, and once each time the app comes back. Never in a loop.
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(1);
  await act(async () => appStateListener?.("active"));
  await flush(5);
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(2);

  await unregisterThisDevice();
  resetDeviceRegistration("signedOut");
  mockAuth = { user: null, isOnboarded: false };
  await rerender({});
  await flush(5);
  // Nor for the next account, with push still to switch off.
  mockAuth = { user: { id: "ben" }, isOnboarded: true };
  await rerender({});
  await flush(5);
  expect(mockFetchDeviceToken).toHaveBeenCalledTimes(3);
  await unmount();

  expect(register).not.toHaveBeenCalled();
  expect(unregister).not.toHaveBeenCalled();
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  logs.forEach((log) => log.mockRestore());
  platform.restore();
});

test("stops listening once the account leaves", async () => {
  const { unmount } = await renderRegistration();
  await flush(5);

  await unmount();

  expect(mockTokenListeners.size).toBe(0);
  expect(appStateListener).toBeNull();
});
