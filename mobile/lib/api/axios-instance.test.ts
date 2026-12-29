import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { onlineManager } from "@tanstack/react-query";
import { onApiChange } from "@/lib/api/changes";
import { isConnectionError, isUnreachableError, mayHaveReachedApi } from "@/lib/api/errors";
import { createAxiosInstance, setSuspendedHandler, setUnauthorizedHandler } from "./axios-instance";

const mockGetAccessToken = jest.fn();
jest.mock("@/lib/auth0", () => ({
  getAccessToken: () => mockGetAccessToken(),
  isTokenRenewalOffline: (error: unknown) => error instanceof Error && error.name === "TokenRenewalOffline",
}));

const onUnauthorized = jest.fn();
const onSuspended = jest.fn();

// The response interceptor's rejection handler, called the way Axios would.
const fail = (status: number, code?: string) => {
  const { handlers } = createAxiosInstance().interceptors.response as unknown as {
    handlers: { rejected: (error: unknown) => Promise<never> }[];
  };
  return handlers[0].rejected({ response: { status, data: { code } } }).catch((error: unknown) => error);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAccessToken.mockResolvedValue(null);
  setUnauthorizedHandler(onUnauthorized);
  setSuspendedHandler(onSuspended);
});

afterAll(() => {
  setUnauthorizedHandler(null);
  setSuspendedHandler(null);
});

test("a 401 calls the session-expired handler", async () => {
  await fail(401);
  expect(onUnauthorized).toHaveBeenCalledTimes(1);
  expect(onSuspended).not.toHaveBeenCalled();
});

test("a 403 ACCOUNT_SUSPENDED calls the suspended handler and still rejects with the code", async () => {
  const error = await fail(403, "ACCOUNT_SUSPENDED");
  expect(onSuspended).toHaveBeenCalledTimes(1);
  expect(onUnauthorized).not.toHaveBeenCalled();
  expect(error).toMatchObject({ status: 403, code: "ACCOUNT_SUSPENDED" });
});

test("any other refusal calls neither", async () => {
  await fail(403, "EVENT_SUSPENDED");
  expect(onSuspended).not.toHaveBeenCalled();
  expect(onUnauthorized).not.toHaveBeenCalled();
});

type Config = { headers: Record<string, string> };

// The request interceptor's fulfilled handler, called the way Axios would.
const prepare = () => {
  const { handlers } = createAxiosInstance().interceptors.request as unknown as {
    handlers: { fulfilled: (config: Config) => Promise<Config> }[];
  };
  return handlers[0].fulfilled({ headers: {} });
};

test("a request carries the access token", async () => {
  mockGetAccessToken.mockResolvedValue("access");
  await expect(prepare()).resolves.toMatchObject({ headers: { Authorization: "Bearer access" } });
});

test("a token that can't be renewed offline fails the request as a connection error, never unauthenticated", async () => {
  mockGetAccessToken.mockRejectedValue(Object.assign(new Error("offline"), { name: "TokenRenewalOffline" }));

  const error = await prepare().catch((caught: unknown) => caught);

  expect(isConnectionError(error)).toBe(true);
  expect(onUnauthorized).not.toHaveBeenCalled();
});

test("a token that can't be renewed while online fails the same way, without blaming the network", async () => {
  mockGetAccessToken.mockRejectedValue(new Error("Auth0 is busy"));

  const error = await prepare().catch((caught: unknown) => caught);

  expect(isConnectionError(error)).toBe(true);
  expect(isUnreachableError(error)).toBe(false);
  expect(error).toMatchObject({ message: expect.stringMatching(/^Everglow can’t check your sign-in right now\./) });
  expect(onUnauthorized).not.toHaveBeenCalled();
});

describe("a request that changes something", () => {
  const over = jest.fn();
  const told = jest.fn((_request: string) => over);
  let stop: () => void;
  beforeEach(() => {
    told.mockClear();
    over.mockClear();
    mockGetAccessToken.mockResolvedValue("access");
    stop = onApiChange(told);
  });
  afterEach(() => {
    stop();
    onlineManager.setOnline(true);
  });
  /** Through the whole client, down to what would go on the wire. */
  const send = (method: string, url: string, respond: (config: object) => Promise<unknown>) =>
    createAxiosInstance()
      .request({ method, url, adapter: respond as never })
      .catch(() => {});
  const ok = async (config: object) => ({ data: {}, status: 200, statusText: "OK", headers: {}, config });
  const noAnswer = async (config: object) =>
    Promise.reject(Object.assign(new Error("Network Error"), { config, request: {}, isAxiosError: true }));
  const refused = async (config: object) =>
    Promise.reject(Object.assign(new Error("Refused"), { config, request: {}, response: { status: 409, data: {} } }));

  test.each([
    ["an answer", ok],
    ["no answer: it may have worked", noAnswer],
    ["a refusal", refused],
  ])("is told of when it is sent and when it is over, with %s", async (_, respond) => {
    const during: number[][] = [];
    await send("DELETE", "https://api.example.com/api/v2/photos/photo-1?reason=x", (config) => {
      during.push([told.mock.calls.length, over.mock.calls.length]);
      return respond(config);
    });
    expect(during).toEqual([[1, 0]]);
    expect(told.mock.calls).toEqual([["delete /photos/photo-1"]]);
    expect(over).toHaveBeenCalledTimes(1);
  });

  test("isn't told of when it is never sent: the phone has no network, or the login can't be renewed", async () => {
    onlineManager.setOnline(false);
    await send("POST", "/api/v2/events/event-1/leave", ok);
    onlineManager.setOnline(true);
    mockGetAccessToken.mockRejectedValue(new Error("Auth0 is busy"));
    await send("POST", "/api/v2/events/event-1/leave", ok);
    expect(told).not.toHaveBeenCalled();
  });

  test("isn't one that reads", async () => {
    await send("GET", "/api/v2/events", ok);
    expect(told).not.toHaveBeenCalled();
  });
});

describe("a phone that counts as offline", () => {
  beforeEach(() => onlineManager.setOnline(false));
  afterEach(() => onlineManager.setOnline(true));
  const adapter = jest.fn(async (config: InternalAxiosRequestConfig) => {
    throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config, {});
  });
  const send = (method: string) =>
    createAxiosInstance()
      .request({ method, url: "/", adapter })
      .catch((caught: unknown) => caught);

  test.each(["post", "patch", "put", "delete"])(
    "sends no change, so %s surely never reached the API",
    async (method) => {
      const error = await send(method);

      expect(adapter).not.toHaveBeenCalled();
      expect(isUnreachableError(error)).toBe(true);
      expect(mayHaveReachedApi(error)).toBe(false);
    },
  );

  test("still tries to read", async () => {
    await send("get");
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  test("a change that did leave may have reached it, whatever the network does after", async () => {
    onlineManager.setOnline(true);
    adapter.mockImplementationOnce(async (config) => {
      onlineManager.setOnline(false);
      throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config, {});
    });
    expect(mayHaveReachedApi(await send("post"))).toBe(true);
  });
});
