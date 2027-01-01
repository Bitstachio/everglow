import { AUTH0_CUSTOM_SCHEME, env } from "@/lib/env";
import {
  getAccessToken,
  getSignedInIdentity,
  hasValidSession,
  isTokenRenewalOffline,
  isUserCancellation,
  loginWithUniversalLogin,
  logoutFromAuth0,
  sessionStillValid,
} from "./auth0";

const mockSteps: string[] = [];
const mockGetCredentials = jest.fn();
const mockHasValidCredentials = jest.fn();
const mockNetInfoFetch = jest.fn();
const mockRevoke = jest.fn();
const mockClearSession = jest.fn();
const mockClearCredentials = jest.fn();
const mockAuthorize = jest.fn();
const mockSaveCredentials = jest.fn();

jest.mock("react-native-auth0", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    auth: { revoke: (...args: unknown[]) => mockRevoke(...args) },
    webAuth: {
      authorize: (...args: unknown[]) => mockAuthorize(...args),
      clearSession: (...args: unknown[]) => mockClearSession(...args),
    },
    credentialsManager: {
      getCredentials: (...args: unknown[]) => mockGetCredentials(...args),
      hasValidCredentials: () => mockHasValidCredentials(),
      clearCredentials: () => mockClearCredentials(),
      saveCredentials: (...args: unknown[]) => mockSaveCredentials(...args),
    },
  })),
  parseIdToken: (idToken: string) => ({ sub: idToken, email: "ada@example.com", name: "Ada" }),
}));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { fetch: () => mockNetInfoFetch() },
}));

type LibraryError = new (error: { name: string; message: string; code: string }) => Error;
const { CredentialsManagerError } = jest.requireActual<{ CredentialsManagerError: LibraryError }>(
  "react-native-auth0/lib/commonjs/core/models/CredentialsManagerError",
);

/** The library's own error for a code its iOS or Android side rejects with, so its mapping is tested too. */
const nativeError = (code: string) => new CredentialsManagerError({ name: code, message: code, code });

/** The login is over: Auth0 refused the refresh token, or there is none. */
const SESSION_OVER = [
  ["iOS, a refused refresh token", "invalid_grant"],
  ["Android, a refused refresh token", "RENEW_FAILED"],
  ["no refresh token", "NO_REFRESH_TOKEN"],
  ["no credentials", "NO_CREDENTIALS"],
  ["a session past its limit", "SESSION_EXPIRED"],
];

/** Nothing is known about the login. */
const NO_ANSWER = [
  ["iOS, a server error", "server_error"],
  ["iOS, Auth0 unavailable", "temporarily_unavailable"],
  ["iOS, too many requests", "too_many_requests"],
  ["iOS, a timeout, no network or an error page", "a0.sdk.internal_error.plain"],
  ["iOS, an empty answer", "a0.sdk.internal_error.empty"],
  ["iOS, an unknown error", "a0.sdk.internal_error.unknown"],
  ["Android, a server error or too many requests", "API_ERROR"],
  ["Android, a timeout or no network", "NO_NETWORK"],
  ["Android, anything else", "CREDENTIAL_MANAGER_ERROR"],
  ["renewed credentials that can't be saved", "STORE_FAILED"],
  ["a code the library doesn't know", "something_new"],
];

const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

beforeEach(() => {
  jest.clearAllMocks();
  mockSteps.length = 0;
  mockGetCredentials.mockResolvedValue({ accessToken: "access", idToken: "id", refreshToken: "refresh-1" });
  mockRevoke.mockImplementation(async () => void mockSteps.push("revoke"));
  mockClearSession.mockImplementation(async () => void mockSteps.push("clearSession"));
  mockClearCredentials.mockImplementation(async () => void mockSteps.push("clearCredentials"));
  mockHasValidCredentials.mockResolvedValue(true);
  mockNetInfoFetch.mockResolvedValue({ isConnected: true, isInternetReachable: true });
});

describe("signing in", () => {
  // The person picks the way in on Auth0's page; the app can't tell them apart until the login comes back.
  test.each([
    ["an email", "auth0|ada"],
    ["Apple", "apple|001234.abc"],
    ["Google", "google-oauth2|123"],
  ])("with %s asks for a login that can be renewed, and saves it", async (_way, sub) => {
    const credentials = { accessToken: "access", idToken: sub, refreshToken: "refresh-1" };
    mockAuthorize.mockResolvedValue(credentials);

    await expect(loginWithUniversalLogin()).resolves.toEqual({ sub, email: "ada@example.com", name: "Ada" });

    expect(mockAuthorize.mock.calls[0][0].scope.split(" ")).toContain("offline_access");
    expect(mockSaveCredentials).toHaveBeenCalledWith(credentials);
  });

  test.each([
    ["signing in", undefined, {}],
    ["signing up", { signup: true }, { screen_hint: "signup" }],
    ["signing in with another account", { freshLogin: true }, { prompt: "login" }],
    ["signing up with another account", { signup: true, freshLogin: true }, { screen_hint: "signup", prompt: "login" }],
  ])("%s asks Auth0 for the right page, always with the same scope and audience", async (_what, options, extra) => {
    mockAuthorize.mockResolvedValue({ accessToken: "access", idToken: "auth0|ada", refreshToken: "refresh-1" });

    await loginWithUniversalLogin(options);

    expect(mockAuthorize).toHaveBeenCalledWith(
      {
        scope: "openid profile email offline_access",
        audience: env.EXPO_PUBLIC_AUTH0_AUDIENCE,
        additionalParameters: extra,
      },
      { customScheme: AUTH0_CUSTOM_SCHEME },
    );
  });

  test.each([
    ["an iPhone", "USER_CANCELLED"],
    ["Android", "a0.session.user_cancelled"],
  ])("closing the page on %s saves nothing, and is no failure", async (_phone, code) => {
    mockAuthorize.mockRejectedValue(Object.assign(new Error("Closed"), { code }));

    const error = await loginWithUniversalLogin().catch((caught: unknown) => caught);

    expect(isUserCancellation(error)).toBe(true);
    expect(mockSaveCredentials).not.toHaveBeenCalled();
  });
});

describe("getAccessToken", () => {
  test("returns the stored token", async () => {
    await expect(getAccessToken()).resolves.toBe("access");
  });

  test("returns null without a session", async () => {
    mockHasValidCredentials.mockResolvedValue(false);
    await expect(getAccessToken()).resolves.toBeNull();
    expect(mockGetCredentials).not.toHaveBeenCalled();
  });

  test.each(SESSION_OVER)("%s leaves the request to the API, whose 401 ends the session", async (_what, code) => {
    mockGetCredentials.mockRejectedValue(nativeError(code));
    await expect(getAccessToken()).resolves.toBeNull();
  });

  test.each(NO_ANSWER)("%s throws, so nothing goes out without a token", async (_what, code) => {
    mockGetCredentials.mockRejectedValue(nativeError(code));

    const online = await getAccessToken().catch((caught: unknown) => caught);
    expect(online).toBeInstanceOf(Error);
    expect(isTokenRenewalOffline(online)).toBe(false);

    mockNetInfoFetch.mockResolvedValue({ isConnected: false, isInternetReachable: false });
    const offline = await getAccessToken().catch((caught: unknown) => caught);
    expect(isTokenRenewalOffline(offline)).toBe(true);
  });

  test("a phone that can't say whether credentials are stored throws too", async () => {
    mockHasValidCredentials.mockRejectedValue(new Error("Storage"));
    await expect(getAccessToken()).rejects.toThrow("The session can't be renewed right now");
  });
});

describe("getSignedInIdentity", () => {
  test.each(SESSION_OVER)("%s is nobody", async (_what, code) => {
    mockGetCredentials.mockRejectedValue(nativeError(code));
    await expect(getSignedInIdentity()).resolves.toBeNull();
  });

  test.each(NO_ANSWER)("%s is not known", async (_what, code) => {
    mockGetCredentials.mockRejectedValue(nativeError(code));
    await expect(getSignedInIdentity()).resolves.toBeUndefined();
  });
});

test("a phone that can't say whether credentials are stored keeps the session", async () => {
  mockHasValidCredentials.mockRejectedValue(new Error("Storage"));
  await expect(hasValidSession()).resolves.toBe(true);
});

test("signing out revokes the refresh token at Auth0 before forgetting it on the phone", async () => {
  await logoutFromAuth0();

  expect(mockRevoke).toHaveBeenCalledWith({ refreshToken: "refresh-1" });
  expect(mockSteps).toEqual(["revoke", "clearSession", "clearCredentials"]);
  expect(warn).not.toHaveBeenCalled();
});

test("a revoke Auth0 refuses is logged, and the phone still signs out", async () => {
  mockRevoke.mockRejectedValue(Object.assign(new Error("Unauthorized"), { code: "invalid_grant" }));

  await expect(logoutFromAuth0()).resolves.toBeUndefined();

  expect(mockSteps).toEqual(["clearSession", "clearCredentials"]);
  expect(warn).toHaveBeenCalledWith("auth.sign_out.revoke_failed", { reason: "invalid_grant" });
  expect(JSON.stringify(warn.mock.calls)).not.toContain("refresh-1");
});

test("credentials that can't be read are logged, and the phone still signs out", async () => {
  mockGetCredentials.mockRejectedValue(Object.assign(new Error("No credentials"), { name: "CredentialsManagerError" }));

  await logoutFromAuth0();

  expect(mockRevoke).not.toHaveBeenCalled();
  expect(mockSteps).toEqual(["clearSession", "clearCredentials"]);
  expect(warn).toHaveBeenCalledWith("auth.sign_out.revoke_failed", { reason: "CredentialsManagerError" });
});

test("a session without a refresh token has nothing to revoke", async () => {
  mockGetCredentials.mockResolvedValue({ accessToken: "access", idToken: "id" });

  await logoutFromAuth0();

  expect(mockRevoke).not.toHaveBeenCalled();
  expect(mockSteps).toEqual(["clearSession", "clearCredentials"]);
  expect(warn).not.toHaveBeenCalled();
});

describe("sessionStillValid", () => {
  /** As the library does: the stored token comes back untouched unless a renewal is forced. */
  const renewalAnswers = (error: Error | null) =>
    mockGetCredentials.mockImplementation(async (_scope, _minTtl, _parameters, forceRefresh) => {
      if (forceRefresh && error) throw error;
      return { accessToken: "access" };
    });

  test.each(SESSION_OVER)("%s ends the session while the access token still works", async (_what, code) => {
    renewalAnswers(nativeError(code));
    await expect(getAccessToken()).resolves.toBe("access");
    await expect(sessionStillValid()).resolves.toBe(false);
  });

  test("a renewal that goes through keeps the session", async () => {
    renewalAnswers(null);
    await expect(sessionStillValid()).resolves.toBe(true);
  });

  test.each(NO_ANSWER)("%s says nothing, so the session stays", async (_what, code) => {
    renewalAnswers(nativeError(code));
    await expect(sessionStillValid()).resolves.toBe(true);
  });

  test("no stored credentials is no session", async () => {
    mockHasValidCredentials.mockResolvedValue(false);
    await expect(sessionStillValid()).resolves.toBe(false);
  });
});
