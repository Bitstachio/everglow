// Stands in for lib/env.ts. The preview answers every request to this address itself (api.ts).
export const AUTH0_CUSTOM_SCHEME = "everglowmobile";
export const env = {
  // The page itself: the smoke runs several at once, each at its own port.
  EXPO_PUBLIC_API_URL: globalThis.location?.origin ?? "http://127.0.0.1:8791",
  EXPO_PUBLIC_AUTH0_DOMAIN: "",
  EXPO_PUBLIC_AUTH0_CLIENT_ID: "",
  EXPO_PUBLIC_AUTH0_AUDIENCE: "",
  EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: "everglowmobile://password-change/result",
};
