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
      reason: 'refused {"apns":{"reason":"BadTopic","statusCode":400}}',
    });
  });

  it("says Unknown when Expo sent no details", () => {
    expect(refusalOf({ status: "error", message: "no idea" })).toEqual({ code: "Unknown", reason: "no idea" });
  });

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

  it("cuts out every kind of push token, also one the length limit would cut in half", () => {
    const expo = "ExponentPushToken[abcDEF_-123]";
    const apple = "0a1b2c3d".repeat(8);
    const google = `cXyZ_12-34:APA91b${"Qw3rTy_-".repeat(16)}`;
    const { reason } = refusalOf(
      refused({ error: "ExpoError", fcm: { to: google }, apns: { device: apple } }, `"${expo}" failed`),
    );
    expect(reason).toBe('"[token]" failed {"apns":{"device":"[token]"},"fcm":{"to":"[token]"}}');

    const late = refusalOf(refused({ error: "ExpoError" }, `${"why ".repeat(73)}${expo}`)).reason;
    expect(late).toHaveLength(299);
    expect(late).not.toContain("ExponentPushToken");
  });
});
