import { onlineManager } from "@tanstack/react-query";
import { describeSignInFailure, signInFailure, signInFailureMessage } from "./sign-in-failure";

/** As react-native-auth0 gives it. */
const failure = (type: string, message: string, code = "OTHER") => Object.assign(new Error(message), { type, code });
const GENERIC = "Something went wrong. Try again.";
const UNREACHABLE = "Can’t reach Everglow. Try again in a moment.";
const OFFLINE = "You’re offline. Check your Wi-Fi or mobile data, then try again.";

// An iPhone that got no answer: Auth0.swift puts Apple's error behind its own.
const noAnswerOnIphone = failure(
  "UNKNOWN_ERROR",
  'An unexpected error occurred. CAUSE: Unable to complete the operation. CAUSE: Error Domain=NSURLErrorDomain Code=-1001 "The request timed out.".',
  "a0.sdk.internal_error.plain",
);
const unsignedApp = failure(
  "UNKNOWN_ERROR",
  "An unexpected error occurred. CAUSE: Unable to retrieve the private key representation from the Keychain. OSStatus: -34018.",
);

const CASES = [
  ["no answer, on Android", failure("NETWORK_ERROR", "Network error"), "network", UNREACHABLE],
  ["no answer, on an iPhone", noAnswerOnIphone, "network", UNREACHABLE],
  ["the login can't be saved", failure("STORE_FAILED", "Not stored"), "keychain", GENERIC],
  ["an app that isn't signed", unsignedApp, "keychain", GENERIC],
  ["refused", failure("ACCESS_DENIED", "Denied."), "refused", GENERIC],
  ["refused by a rule", failure("UNKNOWN_ERROR", "No.", "unauthorized"), "refused", GENERIC],
  ["anything else", failure("UNKNOWN_ERROR", "An unexpected error occurred."), "unknown", GENERIC],
  ["nothing thrown", undefined, "unknown", GENERIC],
] as const;

afterEach(() => onlineManager.setOnline(true));

test.each(CASES)("%s", (_case, error, kind, words) => {
  expect(signInFailure(error)).toBe(kind);
  expect(signInFailureMessage(error)).toBe(words);
  // Only the app built for the phone tests names the kind.
  expect(signInFailureMessage(error, true)).toBe(`${words} (${kind})`);
});

test("without a network it says so, whatever the library calls it", () => {
  onlineManager.setOnline(false);
  expect(signInFailureMessage(failure("UNKNOWN_ERROR", "An unexpected error occurred."))).toBe(OFFLINE);
  expect(signInFailureMessage(noAnswerOnIphone)).toBe(OFFLINE);
});

test("the log has nothing of the library's message or code", () => {
  const error = failure("UNKNOWN_ERROR", "No code for sam%40example.com, 104857203948571029384", "sam@example.com");
  expect(describeSignInFailure(error)).toBe("unknown UNKNOWN_ERROR");
  expect(describeSignInFailure(new Error("sam@example.com"))).toBe("unknown");
  expect(describeSignInFailure(undefined)).toBe("unknown");
});
