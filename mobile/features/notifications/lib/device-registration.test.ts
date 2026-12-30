import { devicesControllerRegister, devicesControllerUnregister } from "@/lib/api/generated";
import {
  finishSwitchOff,
  forgetThisDevice,
  isThisDeviceRegistered,
  registerThisDevice,
  resetDeviceRegistration,
  unregisterThisDevice,
} from "./device-registration";
import { getDevicePushToken, getExpoPushToken, pushProjectIfAllowed, switchPushOff } from "./push";

const mockStore = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => mockStore.set(key, value),
  deleteItemAsync: (key: string) => Promise.resolve(void mockStore.delete(key)),
}));
let mockTimeZone: string | null = "America/Halifax";
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "en-CA" }],
  getCalendars: () => [{ timeZone: mockTimeZone }],
}));
jest.mock("@/lib/api/generated", () => ({
  devicesControllerRegister: jest.fn(),
  devicesControllerUnregister: jest.fn(),
}));
jest.mock("./push", () => ({
  pushProjectIfAllowed: jest.fn(),
  getDevicePushToken: jest.fn(),
  getExpoPushToken: jest.fn(),
  switchPushOff: jest.fn(),
}));

const register = jest.mocked(devicesControllerRegister);
const unregister = jest.mocked(devicesControllerUnregister);
const projectIfAllowed = jest.mocked(pushProjectIfAllowed);
const deviceToken = jest.mocked(getDevicePushToken);
const expoToken = jest.mocked(getExpoPushToken);
const switchOff = jest.mocked(switchPushOff);

const ADA = "ada";
const BEN = "ben";
const DEVICE_ID = "77777777-7777-4777-8777-777777777777";
const APNS = { type: "ios" as const, data: "apns-1" };
const TOKEN = "ExponentPushToken[abc]";

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

beforeEach(async () => {
  // Each test starts from a phone nobody is signed in on.
  mockStore.clear();
  resetDeviceRegistration("signedOut");
  await finishSwitchOff();
  mockTimeZone = "America/Halifax";
  jest.clearAllMocks();
  projectIfAllowed.mockResolvedValue("project-1");
  deviceToken.mockResolvedValue(APNS);
  expoToken.mockResolvedValue(TOKEN);
  register.mockResolvedValue({ data: { data: { id: DEVICE_ID } } } as never);
  unregister.mockResolvedValue({} as never);
  switchOff.mockResolvedValue(undefined);
});

describe("registerThisDevice", () => {
  it("registers the Expo token for the device token, and keeps the id for sign-out", async () => {
    await expect(registerThisDevice(ADA)).resolves.toBe(true);

    expect(expoToken).toHaveBeenCalledWith("project-1", APNS);
    expect(register).toHaveBeenCalledWith({
      body: { token: TOKEN, platform: "IOS", locale: "en-CA", timezone: "America/Halifax" },
      throwOnError: true,
    });
    expect(mockStore.get("push.device-id")).toBe(DEVICE_ID);
    expect(isThisDeviceRegistered(ADA)).toBe(true);
  });

  it("does nothing where this phone can't have a token (simulator, no EAS project, not allowed)", async () => {
    projectIfAllowed.mockResolvedValue(null);

    await expect(registerThisDevice(ADA)).resolves.toBe(false);
    expect(deviceToken).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(isThisDeviceRegistered(ADA)).toBe(false);
  });

  it("uses a device token it is handed instead of fetching one", async () => {
    const fcm = { type: "android" as const, data: "fcm-2" };

    await registerThisDevice(ADA, fcm);

    expect(deviceToken).not.toHaveBeenCalled();
    expect(expoToken).toHaveBeenCalledWith("project-1", fcm);
  });

  it("never registers the same device token twice for the account", async () => {
    await registerThisDevice(ADA);
    await expect(registerThisDevice(ADA, APNS)).resolves.toBe(false);
    await expect(registerThisDevice(ADA)).resolves.toBe(false);

    expect(register).toHaveBeenCalledTimes(1);
  });

  it("registers a new device token, and the same one for another account", async () => {
    await registerThisDevice(ADA);
    await registerThisDevice(ADA, { type: "ios", data: "apns-2" });
    resetDeviceRegistration("signedOut");
    await registerThisDevice(BEN, { type: "ios", data: "apns-2" });

    expect(register).toHaveBeenCalledTimes(3);
  });

  it("registers again once the phone is in another time zone", async () => {
    await registerThisDevice(ADA);

    mockTimeZone = "America/Vancouver";

    expect(isThisDeviceRegistered(ADA)).toBe(false);
    await expect(registerThisDevice(ADA)).resolves.toBe(true);
    expect(register.mock.calls.map(([options]) => options.body.timezone)).toEqual([
      "America/Halifax",
      "America/Vancouver",
    ]);
    await expect(registerThisDevice(ADA)).resolves.toBe(false);
  });

  it("registers without a time zone when the phone does not say", async () => {
    mockTimeZone = null;

    await expect(registerThisDevice(ADA)).resolves.toBe(true);
    expect(register.mock.calls[0][0].body.timezone).toBeUndefined();
  });

  it("runs one at a time: a token reported while the first is in flight finds it registered", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);

    const first = registerThisDevice(ADA);
    const second = registerThisDevice(ADA, APNS);
    await Promise.resolve();
    put.resolve({ data: { data: { id: DEVICE_ID } } });

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("tries again after a request that failed", async () => {
    register.mockRejectedValueOnce(new Error("offline"));

    await expect(registerThisDevice(ADA)).rejects.toThrow("offline");
    await expect(registerThisDevice(ADA, APNS)).resolves.toBe(true);
  });

  it("keeps no id from a request that lands after the account left", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);

    const registering = registerThisDevice(ADA);
    await new Promise(setImmediate);
    expect(register).toHaveBeenCalled();
    resetDeviceRegistration("signedOut");
    put.resolve({ data: { data: { id: DEVICE_ID } } });

    await expect(registering).resolves.toBe(false);
    expect(mockStore.has("push.device-id")).toBe(false);
    expect(isThisDeviceRegistered(ADA)).toBe(false);
  });

  it("starts nothing for an account that has gone before its turn came", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);
    const first = registerThisDevice(ADA);
    const queued = registerThisDevice(ADA, { type: "ios", data: "apns-2" });
    await new Promise(setImmediate);

    resetDeviceRegistration("signedOut");
    put.resolve({ data: { data: { id: DEVICE_ID } } });

    await expect(first).resolves.toBe(false);
    await expect(queued).resolves.toBe(false);
    expect(register).toHaveBeenCalledTimes(1);
  });
});

describe("unregisterThisDevice", () => {
  it("removes the registration on the API and forgets it here", async () => {
    mockStore.set("push.device-id", DEVICE_ID);

    await unregisterThisDevice();

    expect(unregister).toHaveBeenCalledWith({ path: { deviceId: DEVICE_ID }, throwOnError: true });
    expect(mockStore.has("push.device-id")).toBe(false);
  });

  it("waits for a registration in flight, so a quick sign-out still removes it", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);
    void registerThisDevice(ADA);
    await new Promise(setImmediate);

    const signingOut = unregisterThisDevice();
    put.resolve({ data: { data: { id: DEVICE_ID } } });
    await signingOut;

    expect(unregister).toHaveBeenCalledWith({ path: { deviceId: DEVICE_ID }, throwOnError: true });
    expect(mockStore.has("push.device-id")).toBe(false);
  });

  it("starts no new registration while signing out", async () => {
    const signingOut = unregisterThisDevice();

    await expect(registerThisDevice(ADA)).resolves.toBe(false);
    await signingOut;
    expect(register).not.toHaveBeenCalled();
  });

  it("removes nothing once the account was cleared while it waited", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);
    void registerThisDevice(ADA);
    await new Promise(setImmediate);

    const signingOut = unregisterThisDevice();
    // The sign-out gave up waiting, and the session is gone.
    resetDeviceRegistration("signedOut");
    put.resolve({ data: { data: { id: DEVICE_ID } } });
    await signingOut;

    expect(unregister).not.toHaveBeenCalled();
    expect(mockStore.has("push.device-id")).toBe(false);
  });

  it("makes no request when this phone was never registered", async () => {
    await unregisterThisDevice();

    expect(unregister).not.toHaveBeenCalled();
  });
});

describe("resetDeviceRegistration", () => {
  it("opens registration again for the next account", async () => {
    void unregisterThisDevice();
    resetDeviceRegistration("signedOut");

    await expect(registerThisDevice(BEN)).resolves.toBe(true);
  });
});

describe("an account that left without the API confirming it", () => {
  const offline = new Error("offline");
  /** Ada is registered, and signs out while the API can't be reached. */
  const adaSignsOutOffline = async () => {
    await registerThisDevice(ADA);
    unregister.mockRejectedValueOnce(offline);
    await expect(unregisterThisDevice()).rejects.toThrow("offline");
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();
  };

  it("switches push off on the phone, once", async () => {
    await adaSignsOutOffline();
    await finishSwitchOff();

    expect(switchOff).toHaveBeenCalledTimes(1);
    expect(mockStore.has("push.device-id")).toBe(false);
  });

  it("leaves push alone when the API did confirm, and on a phone that never registered", async () => {
    await registerThisDevice(ADA);
    await unregisterThisDevice();
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();

    projectIfAllowed.mockResolvedValue(null);
    await registerThisDevice(BEN);
    await unregisterThisDevice();
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();

    expect(switchOff).not.toHaveBeenCalled();
  });

  it("leaves push alone when nothing said the session is over", async () => {
    await registerThisDevice(ADA);
    resetDeviceRegistration("sessionLeft");
    await finishSwitchOff();

    expect(switchOff).not.toHaveBeenCalled();
    expect(mockStore.get("push.device-id")).toBe(DEVICE_ID);
  });

  it("switches push off when the next sign-in is for another account, and that one turns it on again", async () => {
    await registerThisDevice(ADA);
    resetDeviceRegistration("switchingAccount");
    await finishSwitchOff();
    expect(switchOff).toHaveBeenCalledTimes(1);
    expect(mockStore.has("push.device-id")).toBe(false);

    await expect(registerThisDevice(BEN)).resolves.toBe(true);
    expect(mockStore.get("push.device-id")).toBe(DEVICE_ID);
    await finishSwitchOff();
    expect(switchOff).toHaveBeenCalledTimes(1);
  });

  it("tries again until it worked, and then no more", async () => {
    switchOff.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    await adaSignsOutOffline();
    expect(switchOff).toHaveBeenCalledTimes(2);

    await finishSwitchOff();
    await finishSwitchOff();

    expect(switchOff).toHaveBeenCalledTimes(3);
  });

  it("switches off when the sign-out gave up on an answer, which can't touch the next account", async () => {
    await registerThisDevice(ADA);
    const answer = deferred<unknown>();
    unregister.mockReturnValueOnce(answer.promise as never);
    const signingOut = unregisterThisDevice();
    await new Promise(setImmediate);
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();
    expect(switchOff).toHaveBeenCalledTimes(1);

    await registerThisDevice(BEN);
    answer.resolve({});
    await signingOut;

    expect(mockStore.get("push.device-id")).toBe(DEVICE_ID);
  });

  it("switches off after a registration nobody heard the answer of", async () => {
    register.mockRejectedValueOnce(offline);
    await expect(registerThisDevice(ADA)).rejects.toThrow("offline");

    await unregisterThisDevice();
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();

    expect(unregister).not.toHaveBeenCalled();
    expect(switchOff).toHaveBeenCalledTimes(1);
  });

  it("switches off again when the next account signs out before Expo has answered", async () => {
    await adaSignsOutOffline();
    expect(switchOff).toHaveBeenCalledTimes(1);

    const answer = deferred<string>();
    expoToken.mockReturnValueOnce(answer.promise);
    const registering = registerThisDevice(BEN);
    await new Promise(setImmediate);
    expect(expoToken).toHaveBeenCalledTimes(2);
    // The wait for that answer runs out, and the account is cleared.
    const signingOut = unregisterThisDevice();
    resetDeviceRegistration("signedOut");
    answer.reject(offline);
    await expect(registering).rejects.toThrow("offline");
    await signingOut;
    await finishSwitchOff();

    expect(register).toHaveBeenCalledTimes(1);
    expect(switchOff).toHaveBeenCalledTimes(2);
  });

  it("switches off after a registration that lands once the account has gone", async () => {
    const put = deferred<unknown>();
    register.mockReturnValueOnce(put.promise as never);
    const registering = registerThisDevice(ADA);
    await new Promise(setImmediate);

    resetDeviceRegistration("signedOut");
    await new Promise(setImmediate);
    expect(switchOff).not.toHaveBeenCalled();
    put.resolve({ data: { data: { id: DEVICE_ID } } });
    await registering;
    await finishSwitchOff();

    expect(switchOff).toHaveBeenCalledTimes(1);
  });

  it("finishes before the next account asks for a token, and never touches push after that", async () => {
    switchOff.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    await adaSignsOutOffline();
    deviceToken.mockClear();

    await registerThisDevice(BEN, { type: "ios", data: "apns-of-ada" });
    await finishSwitchOff();

    expect(switchOff).toHaveBeenCalledTimes(3);
    expect(switchOff.mock.invocationCallOrder[2]).toBeLessThan(deviceToken.mock.invocationCallOrder[0]);
    // The token handed over was from before the switch-off.
    expect(expoToken).toHaveBeenLastCalledWith("project-1", APNS);
  });

  it("registers the next account all the same when it can't finish, and gives up on it then", async () => {
    switchOff.mockRejectedValue(offline);
    await adaSignsOutOffline();

    await expect(registerThisDevice(BEN)).resolves.toBe(true);
    switchOff.mockClear();
    await finishSwitchOff();

    expect(switchOff).not.toHaveBeenCalled();
    expect(isThisDeviceRegistered(BEN)).toBe(true);
  });
});

describe("the sign-out note, until a registration succeeds", () => {
  const offline = new Error("offline");
  const ANDROID = (data: string) => ({ type: "android" as const, data });
  /** Whether this phone takes pushes, as the calls so far left it. */
  let pushIsOn = false;

  beforeEach(() => {
    pushIsOn = false;
    deviceToken.mockImplementation(async () => {
      pushIsOn = true;
      return APNS;
    });
    switchOff.mockImplementation(async () => {
      pushIsOn = false;
    });
  });

  /** Ada signs out without a network. Her iPhone switches push off all the same. */
  const adaSignsOutOffline = async () => {
    await registerThisDevice(ADA);
    unregister.mockRejectedValueOnce(offline);
    await unregisterThisDevice().catch(() => undefined);
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();
    expect(pushIsOn).toBe(false);
  };
  /** The app is closed and opened: what it keeps in memory goes, what it stored stays. */
  const reopen = () => resetDeviceRegistration("sessionLeft");

  it.each([
    ["another account", BEN],
    ["the same person", ADA],
  ])("switches push off again each time registering %s fails, and leaves it on once it works", async (_, next) => {
    await adaSignsOutOffline();

    for (const step of [register, expoToken, register] as jest.Mock[]) {
      step.mockRejectedValueOnce(offline);
      await expect(registerThisDevice(next)).rejects.toThrow("offline");
      expect(pushIsOn).toBe(false);
    }
    await expect(registerThisDevice(next)).resolves.toBe(true);
    expect(pushIsOn).toBe(true);

    // Nothing is left of it: a later failure is no reason to switch off.
    switchOff.mockClear();
    register.mockRejectedValueOnce(offline);
    await registerThisDevice(next, { type: "ios", data: "apns-2" }).catch(() => undefined);
    await finishSwitchOff();
    expect(switchOff).not.toHaveBeenCalled();
  });

  it.each(["is signed in", "has nobody signed in"])(
    "switches push off at the next launch when the app was closed halfway, and %s",
    async (then) => {
      await adaSignsOutOffline();
      // Never answered: the app is gone before that.
      const stored = new Map<string, string>();
      expoToken.mockImplementationOnce(async () => {
        mockStore.forEach((value, key) => stored.set(key, value));
        throw offline;
      });
      await registerThisDevice(BEN).catch(() => undefined);
      mockStore.clear();
      stored.forEach((value, key) => mockStore.set(key, value));
      pushIsOn = true;

      switchOff.mockClear();
      reopen();
      if (then === "is signed in") {
        expoToken.mockRejectedValueOnce(offline);
        await registerThisDevice(BEN).catch(() => undefined);
      } else await finishSwitchOff();

      expect(switchOff).toHaveBeenCalled();
      expect(pushIsOn).toBe(false);
    },
  );

  it("switches off what is left even when the next account doesn't allow notifications", async () => {
    switchOff.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    await registerThisDevice(ADA);
    resetDeviceRegistration("signedOut");
    await finishSwitchOff();
    expect(pushIsOn).toBe(true);

    projectIfAllowed.mockResolvedValue(null);
    await expect(registerThisDevice(BEN)).resolves.toBe(false);
    expect(pushIsOn).toBe(false);

    // Allowed later, and it fails: still off.
    projectIfAllowed.mockResolvedValue("project-1");
    register.mockRejectedValueOnce(offline);
    await registerThisDevice(BEN).catch(() => undefined);
    expect(pushIsOn).toBe(false);
  });

  it("is off after a sign-out while the next account was registering, whether that worked or not", async () => {
    for (const answer of ["works", "fails"]) {
      await adaSignsOutOffline();
      const put = deferred<unknown>();
      register.mockReturnValueOnce(put.promise as never);
      const registering = registerThisDevice(BEN).catch(() => false);
      await new Promise(setImmediate);
      expect(pushIsOn).toBe(true);

      const signingOut = unregisterThisDevice();
      resetDeviceRegistration("signedOut");
      if (answer === "works") put.resolve({ data: { data: { id: DEVICE_ID } } });
      else put.reject(offline);
      await expect(registering).resolves.toBe(false);
      await signingOut;
      await finishSwitchOff();
      expect(pushIsOn).toBe(false);
    }
  });

  it("tries once per launch or return on Android, where switching off changes the token and each one is reported", async () => {
    await adaSignsOutOffline();
    deviceToken.mockClear();
    register.mockRejectedValue(offline);
    const reports: Promise<unknown>[] = [];
    let tokens = 0;
    deviceToken.mockImplementation(async () => {
      pushIsOn = true;
      const token = ANDROID(`fcm-${(tokens += 1)}`);
      // Reported a moment later, as the phone does.
      setTimeout(() => reports.push(registerThisDevice(BEN, token).catch(() => undefined)), 0);
      return token;
    });

    void registerThisDevice(BEN).catch(() => undefined);
    void registerThisDevice(BEN).catch(() => undefined);
    for (let turn = 0; turn < 40; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reports).toHaveLength(2);
    expect(deviceToken).toHaveBeenCalledTimes(2);
    expect(pushIsOn).toBe(false);
    register.mockReset();
  });
});

describe("forgetThisDevice", () => {
  it("drops the stored id", () => {
    mockStore.set("push.device-id", DEVICE_ID);

    forgetThisDevice();

    expect(mockStore.has("push.device-id")).toBe(false);
  });
});
