import { isCredentialError, refusalOf } from "./expo-push-refusal";
import { ExpoPushError } from "./expo-push.types";

const refused = (details: ExpoPushError["details"], message = "refused"): ExpoPushError => ({
  status: "error",
  message,
  details,
});

describe("refusalOf", () => {
  it("keeps Expo's code and says what Apple or Google answered", () => {
    expect(refusalOf(refused({ error: "ProviderError", apns: { reason: "BadTopic", statusCode: 400 } }))).toEqual({
      code: "ProviderError",
      reason: "reason=BadTopic statusCode=400",
    });
  });

  it("reads Google's error fields wherever they are in its answer", () => {
    const fcm = { error: { code: 400, status: "INVALID_ARGUMENT", details: [{ errorCode: "INVALID_ARGUMENT" }] } };
    expect(refusalOf(refused({ error: "DeveloperError", fcm })).reason).toBe(
      "code=400 status=INVALID_ARGUMENT errorCode=INVALID_ARGUMENT",
    );
  });

  it("says Unknown when Expo sent no details", () => {
    expect(refusalOf({ status: "error", message: "no idea" })).toEqual({ code: "Unknown", reason: "" });
  });

  it.each([[42], [null], [{ name: "ProviderError" }], [["ProviderError"]]])(
    "says Unknown, and does not throw, when Expo's error is not text: %j",
    (error) => {
      const details = { error, apns: { reason: "BadTopic" } } as never;
      expect(refusalOf(refused(details))).toEqual({ code: "Unknown", reason: "reason=BadTopic" });
    },
  );

  it.each(["a sentence about something", "0a1b2c3d".repeat(8), ""])(
    "says Unknown when Expo's error is not one short word: %j",
    (error) => expect(refusalOf(refused({ error })).code).toBe("Unknown"),
  );

  // The first is a real answer: https://github.com/expo/expo/issues/12317#issuecomment-806892659
  it.each([
    ["MismatchSenderId", { error: "ProviderError", fcm: { error: "MismatchSenderId" } }],
    ["InvalidProviderToken", { error: "ProviderError", apns: { reason: "InvalidProviderToken", statusCode: 403 } }],
    ["TopicDisallowed", { error: "DeveloperError", apns: { reason: "TopicDisallowed", statusCode: 400 } }],
    // Google's answer as text inside the text.
    ["SENDER_ID_MISMATCH", { error: "DeveloperError", fcm: { response: '{\n "errorCode": "SENDER_ID_MISMATCH"\n}' } }],
  ])("finds our credentials to be the problem: %s", (code, details) => {
    expect(refusalOf(refused(details)).code).toBe(code);
    expect(isCredentialError(code)).toBe(true);
  });

  it.each(["ProviderError", "ExpoError", "DeviceNotRegistered", "MessageRateExceeded", "MessageTooBig"])(
    "does not call %s a credential problem",
    (code) => expect(isCredentialError(refusalOf(refused({ error: code })).code)).toBe(false),
  );

  it("keeps InvalidCredentials and DeviceNotRegistered as they are, whatever is inside", () => {
    const apns = { reason: "InvalidProviderToken", statusCode: 403 };
    expect(refusalOf(refused({ error: "InvalidCredentials", apns })).code).toBe("InvalidCredentials");
    expect(refusalOf(refused({ error: "DeviceNotRegistered", apns })).code).toBe("DeviceNotRegistered");
  });

  it("takes only the error fields, and only when they hold a name or a number", () => {
    const { reason } = refusalOf(
      refused(
        {
          error: "ExpoError",
          apns: { reason: "BadTopic", device: "aPhone" },
          fcm: { error: "a sentence about something", status: "0a1b2c3d".repeat(8), body: { to: "a phone" } },
        },
        "a message",
      ),
    );
    expect(reason).toBe("reason=BadTopic");
  });
});
