// A request from start to end: the real Auth0 calls and interceptors, with only
// the library's native side and the network made up.
import { createAxiosInstance, setUnauthorizedHandler } from "./axios-instance";
import { isConnectionError } from "./errors";

const mockGetCredentials = jest.fn();
jest.mock("react-native-auth0", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    credentialsManager: { hasValidCredentials: async () => true, getCredentials: () => mockGetCredentials() },
  })),
}));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { fetch: async () => ({ isConnected: true, isInternetReachable: true }) },
}));

const onUnauthorized = jest.fn();
const sent = jest.fn();

/** An API that answers 401 to a request without a token, as ours does. */
const request = () => {
  const instance = createAxiosInstance();
  instance.defaults.adapter = async (config) => {
    sent(config.headers.Authorization);
    if (config.headers.Authorization) return { data: "ok", status: 200, statusText: "", headers: {}, config };
    throw Object.assign(new Error("401"), { response: { status: 401, data: { code: "UNAUTHORIZED" } } });
  };
  return instance.get("https://api.example/me");
};
const failure = (type: string) => Object.assign(new Error(type), { type });

beforeEach(() => {
  jest.clearAllMocks();
  setUnauthorizedHandler(onUnauthorized);
});
afterAll(() => setUnauthorizedHandler(null));

test("Auth0 failing to answer signs nobody out, and the next try works", async () => {
  mockGetCredentials.mockRejectedValueOnce(failure("API_ERROR")).mockResolvedValue({ accessToken: "renewed" });

  const error = await request().catch((caught: unknown) => caught);
  expect(isConnectionError(error)).toBe(true);
  expect(sent).not.toHaveBeenCalled();
  expect(onUnauthorized).not.toHaveBeenCalled();

  await expect(request()).resolves.toMatchObject({ data: "ok" });
  expect(sent).toHaveBeenCalledWith("Bearer renewed");
});

test("a login Auth0 refuses still ends the session", async () => {
  mockGetCredentials.mockRejectedValue(failure("RENEW_FAILED"));
  await request().catch(() => undefined);
  expect(onUnauthorized).toHaveBeenCalledWith("UNAUTHORIZED");
});
