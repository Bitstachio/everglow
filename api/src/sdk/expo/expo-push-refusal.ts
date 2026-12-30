import { EXPO_CREDENTIAL_ERRORS, EXPO_DEVICE_NOT_REGISTERED, ExpoPushError } from "./expo-push.types";

/** What Expo said about one refused message, safe to store and to log. */
export interface PushRefusal {
  /** Expo's code, or the one inside it that says our credentials are the problem. Fits NotificationDelivery.error. */
  code: string;
  /** The error fields of Apple's or Google's own answer, such as `reason=BadTopic statusCode=400`. Often empty. */
  reason: string;
}

const MAX_CODE_LENGTH = 64;
const MAX_REASON_LENGTH = 200;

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

/** Where Apple (`reason`, `statusCode`) and Google (the rest) put what went wrong. */
const REASON_FIELDS = ["reason", "statusCode", "error", "status", "errorCode", "code"];

/** Their error names and numbers are one short word each. */
const isErrorName = (value: unknown): boolean =>
  (typeof value === "string" || typeof value === "number") && /^\w{1,40}$/.test(String(value));

/** Those fields as `name=value`, wherever they are in the answer. Nothing else in it is read. */
const reasonsIn = (answer: unknown): string[] => {
  if (typeof answer !== "object" || answer === null) return [];
  return Object.entries(answer).flatMap(([key, value]) =>
    REASON_FIELDS.includes(key) && isErrorName(value) ? [`${key}=${value}`] : reasonsIn(value),
  );
};

/**
 * Expo often answers with a code of its own, such as `ProviderError`, and
 * keeps what Apple or Google said in `details.apns` or `details.fcm`:
 * `{ error: "ProviderError", fcm: { error: "MismatchSenderId" } }`. Expo
 * doesn't document what is in those two, so our credential names are looked
 * for anywhere in them, and the log gets their error fields only. A phone that
 * is gone keeps its own code: it is unregistered, whatever else is said.
 */
export const refusalOf = ({ details }: ExpoPushError): PushRefusal => {
  const { error, apns, fcm } = details ?? {};
  const outer = typeof error === "string" ? error : "Unknown";
  const isKnown = outer === EXPO_DEVICE_NOT_REGISTERED || EXPO_CREDENTIAL_ERRORS.includes(outer);
  const inner = isKnown ? undefined : CREDENTIAL_NAMES.exec(JSON.stringify({ apns, fcm }))?.[1];
  return {
    code: (inner ?? outer).slice(0, MAX_CODE_LENGTH),
    reason: reasonsIn({ apns, fcm }).join(" ").slice(0, MAX_REASON_LENGTH),
  };
};

export const isCredentialError = (code: string): boolean => CREDENTIAL_NAMES.test(code);
