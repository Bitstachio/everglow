import { getCalendars, getLocales } from "expo-localization";
import type { DevicePushToken } from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { unwrapEnvelope } from "@/lib/api/envelope";
import type { AccountClearedReason } from "@/lib/account-cleared";
import { devicesControllerRegister, devicesControllerUnregister } from "@/lib/api/generated";
import { getDevicePushToken, getExpoPushToken, pushProjectIfAllowed, switchPushOff } from "./push";

/**
 * The id the API gave this phone's registration, kept so sign-out can remove
 * it (docs/notifications.md §2). The token itself is not kept: Expo hands it
 * out again on demand.
 */
const DEVICE_ID_KEY = "push.device-id";

/**
 * Kept in place of the id while a registration has begun and the API hasn't
 * confirmed it: the phone may get pushes, and there is no id to remove.
 */
const UNCONFIRMED = "unconfirmed";

/**
 * "1" while this phone may still get pushes for an account that left it: the
 * API didn't confirm that it removed the registration. Stays until push is off
 * on the phone itself, or the next account has taken the registration over.
 * Overwritten rather than deleted: only writes happen at once.
 */
const SWITCH_OFF_KEY = "push.switch-off";

/**
 * Registration state for the account on this phone, in memory.
 *
 * - `generation` moves on whenever the account is cleared, so a request that
 *   lands after sign-out or for a previous account stores nothing.
 * - `queue` runs registrations and switch-offs one at a time: a token listener
 *   that fires while the launch registration is in flight waits for it, then
 *   finds the token already registered.
 * - `registered` is the account, device token and time zone the API last
 *   accepted, so the same phone never registers twice in a session, and does
 *   register again when its person has travelled.
 * - `closing` is set by sign-out: nothing new starts while it waits for the
 *   request in flight.
 */
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();
let registered: { userId: string; deviceToken: string; timezone: string | undefined } | null = null;
let closing = false;

const read = (key: string): string | null => {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
};

const store = (key: string, value: string): void => {
  try {
    SecureStore.setItem(key, value);
  } catch {
    // Keychain unavailable: sign-out can't unregister, and the next sign-in on this phone takes the token over.
  }
};

/** Forget this phone's registration locally: the API has removed it, or it went with the account. */
export const forgetThisDevice = async (): Promise<void> => {
  try {
    await SecureStore.deleteItemAsync(DEVICE_ID_KEY);
  } catch {
    // Nothing stored.
  }
};

/** Switches push off on the phone if that is still to do. True when it did; what fails stays to do. */
const switchOffIfLeft = async (): Promise<boolean> => {
  if (read(SWITCH_OFF_KEY) !== "1") return false;
  try {
    await switchPushOff();
  } catch {
    // Android without a network. Tried again when it is back, and at the next launch.
    return false;
  }
  store(SWITCH_OFF_KEY, "0");
  return true;
};

/**
 * Tries again what a sign-out couldn't finish. For when nobody is signed in:
 * registering the next account does this itself, before it asks for a token.
 */
export const finishSwitchOff = (): Promise<unknown> => {
  queue = queue.then(switchOffIfLeft);
  return queue;
};

const deviceTokenKey = ({ data }: DevicePushToken): string => (typeof data === "string" ? data : JSON.stringify(data));

/** The phone's IANA time zone now: its person's mornings are when pushes may come (docs/notifications.md §3). */
const phoneTimeZone = (): string | undefined => getCalendars()[0]?.timeZone ?? undefined;

/** Whether this session already registered this phone for the account, in the time zone it is in now. */
export const isThisDeviceRegistered = (userId: string): boolean =>
  registered?.userId === userId && registered.timezone === phoneTimeZone();

const isRegistered = (userId: string, deviceToken: string) =>
  isThisDeviceRegistered(userId) && registered?.deviceToken === deviceToken;

const register = async (userId: string, at: number, given?: DevicePushToken): Promise<boolean> => {
  const current = () => at === generation;
  if (!current() || (given && isRegistered(userId, deviceTokenKey(given)))) return false;

  const projectId = await pushProjectIfAllowed();
  if (!projectId || !current()) return false;
  // Before the token: a switch-off after it would end this account's pushes too.
  const switchedOff = await switchOffIfLeft();
  if (!current()) return false;
  // Before the token too: asking for one can turn push on again even when no answer comes, so a
  // sign-out from here on has something to switch off.
  if (!read(DEVICE_ID_KEY)) store(DEVICE_ID_KEY, UNCONFIRMED);
  // A fresh fetch fires the token listeners; they queue behind this and find it registered.
  const devicePushToken = given && !switchedOff ? given : await getDevicePushToken();
  const deviceToken = deviceTokenKey(devicePushToken);
  if (!current() || isRegistered(userId, deviceToken)) return false;

  const token = await getExpoPushToken(projectId, devicePushToken);
  if (!current()) return false;
  const timezone = phoneTimeZone();
  const { data } = await devicesControllerRegister({
    body: {
      token,
      platform: Platform.OS === "ios" ? "IOS" : "ANDROID",
      locale: getLocales()[0]?.languageTag,
      timezone,
    },
    throwOnError: true,
  });
  // Signed out, or another account, while the request was out: the id isn't this session's to keep.
  if (!current()) return false;
  store(DEVICE_ID_KEY, unwrapEnvelope(data).id);
  // The registration is this account's now, so nothing is left of the one before.
  if (read(SWITCH_OFF_KEY) === "1") store(SWITCH_OFF_KEY, "0");
  registered = { userId, deviceToken, timezone };
  return true;
};

/**
 * Registers this phone for the signed-in account, when it can have a push
 * token. Safe to call on every launch: the API keeps one row per token, and
 * a token this session already registered is skipped. `devicePushToken` is
 * the one a token listener was handed. False when nothing was registered.
 */
export const registerThisDevice = (userId: string, devicePushToken?: DevicePushToken): Promise<boolean> => {
  if (closing) return Promise.resolve(false);
  const at = generation;
  const job = queue.then(() => register(userId, at, devicePushToken));
  queue = job.catch(() => undefined);
  return job;
};

/**
 * On sign-out, while the access token still works: no more pushes for this
 * account on this phone. Waits for a registration in flight first, so its id
 * is there to remove. The caller bounds the wait (lib/before-sign-out.ts).
 * The id goes only once the API confirms: one that is still here when the
 * account is cleared has push switched off on the phone.
 */
export const unregisterThisDevice = async (): Promise<void> => {
  closing = true;
  const at = generation;
  await queue;
  // Gave up waiting and the account was cleared meanwhile: the token is gone.
  if (at !== generation) return;
  const deviceId = read(DEVICE_ID_KEY);
  if (!deviceId || deviceId === UNCONFIRMED) return;
  await devicesControllerUnregister({ path: { deviceId }, throwOnError: true });
  // An answer that came too late: the id here can be the next account's.
  if (at === generation) await forgetThisDevice();
};

/**
 * The account left this phone, or its session ended: whatever is in flight is
 * for nobody now. A phone the API may still have registered for it switches
 * its own push off, and signing in registers it again. Not when nothing said
 * the session is over (sessionLeft).
 */
export const resetDeviceRegistration = (reason: AccountClearedReason): void => {
  generation += 1;
  registered = null;
  closing = false;
  if (reason !== "sessionLeft" && read(DEVICE_ID_KEY)) {
    store(SWITCH_OFF_KEY, "1");
    void forgetThisDevice();
  }
  void finishSwitchOff();
};
