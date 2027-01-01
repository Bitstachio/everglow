import { onlineManager } from "@tanstack/react-query";
import { describeSignInFailure, signInFailureMessage } from "./sign-in-failure";

/** As react-native-auth0 gives it. */
const failure = (type: string, message: string) => Object.assign(new Error(message), { type, code: "OTHER" });
const GENERIC = "Something went wrong. Try again.";
const UNREACHABLE = "Can’t reach Everglow";
const OFFLINE = "You’re offline";

afterEach(() => onlineManager.setOnline(true));

test.each([
  ["refused", failure("ACCESS_DENIED", "An error occurred when trying to authenticate. CAUSE: Denied."), GENERIC],
  ["not saved", new Error("Failed to store credentials in the Keychain."), GENERIC],
  ["nothing thrown", undefined, GENERIC],
  ["no answer, on Android", failure("NETWORK_ERROR", "Network error"), UNREACHABLE],
])("%s, with a network", (_case, error, words) => {
  expect(signInFailureMessage(error)).toMatch(new RegExp(`^${words}`));
});

test("without a network it says so, whatever the login page threw", () => {
  onlineManager.setOnline(false);
  expect(signInFailureMessage(failure("UNKNOWN_ERROR", "An unexpected error occurred."))).toMatch(
    new RegExp(`^${OFFLINE}`),
  );
  expect(signInFailureMessage(failure("NETWORK_ERROR", "Network error"))).toMatch(new RegExp(`^${OFFLINE}`));
});

test("the log keeps what happened, without an email address or a token", () => {
  const log = describeSignInFailure(
    failure(
      "NO_AUTHORIZATION_CODE",
      "No code in (email=sam.rivera+1@example.com, state=Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA). OSStatus: -34018",
    ),
  );
  expect(log).toBe("NO_AUTHORIZATION_CODE | OTHER | No code in (email=…, state=…). OSStatus: -34018");
});
