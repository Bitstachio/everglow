import { EXPO_CREDENTIAL_ERRORS, EXPO_DEVICE_NOT_REGISTERED, ExpoPushError } from "./expo-push.types";

/** What Expo said about one refused message, safe to store and to log. */
export interface PushRefusal {
  /** Expo's code, or the one inside it that says our credentials are the problem. Fits NotificationDelivery.error. */
  code: string;
  /** Expo's message and Apple's or Google's own answer, without push tokens. */
  reason: string;
}

const MAX_CODE_LENGTH = 64;
const MAX_REASON_LENGTH = 300;

/**
 * Our key, or what it may send to, is the problem. Apple's and Google's names:
 * https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns
 * https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode, and google.rpc.Code for the last two.
 */
const CREDENTIAL_NAMES = new RegExp(
  `\\b(${[
    ...EXPO_CREDENTIAL_ERRORS,
    "InvalidProviderToken",
    "BadCertificate",
    "BadCertificateEnvironment",
    "BadEnvironmentKeyIdInToken",
    "TopicDisallowed",
    "SENDER_ID_MISMATCH",
    "THIRD_PARTY_AUTH_ERROR",
    "PERMISSION_DENIED",
    "UNAUTHENTICATED",
  ].join("|")})\\b`,
);

/** Expo's push tokens, and any run of characters long enough to be one of Apple's or Google's. */
const PUSH_TOKENS = /Expo(?:nent)?PushToken\[[^\]]*\]?|[\w:-]{32,}/g;

/**
 * Expo often answers with a code of its own, such as `ProviderError`, and
 * keeps what Apple or Google said in `details.apns` or `details.fcm`:
 * `{ error: "ProviderError", fcm: { error: "MismatchSenderId" } }`. Those two
 * are searched as text, since Expo doesn't document what is in them. A phone
 * that is gone keeps its own code: it is unregistered, whatever else is said.
 */
export const refusalOf = ({ message, details }: ExpoPushError): PushRefusal => {
  const { error, apns, fcm } = details ?? {};
  const provider = apns || fcm ? JSON.stringify({ apns, fcm }) : "";
  const outer = error ?? "Unknown";
  const isKnown = outer === EXPO_DEVICE_NOT_REGISTERED || EXPO_CREDENTIAL_ERRORS.includes(outer);
  const inner = isKnown ? undefined : CREDENTIAL_NAMES.exec(provider)?.[1];
  return {
    code: (inner ?? outer).slice(0, MAX_CODE_LENGTH),
    // Cut out first, then shortened: half a token would no longer look like one.
    reason: `${message} ${provider}`.replace(PUSH_TOKENS, "[token]").trim().slice(0, MAX_REASON_LENGTH),
  };
};

export const isCredentialError = (code: string): boolean => CREDENTIAL_NAMES.test(code);
