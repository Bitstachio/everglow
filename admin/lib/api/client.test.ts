// @vitest-environment node
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ApiError } from "@/lib/api/api-error";
import { apiGet } from "@/lib/api/client";
import { getAccessToken } from "@/lib/auth/auth0";

vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: vi.fn() }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const TOKEN = "token-that-must-stay-secret";
const PRIVATE = "private-text-from-the-response";
const schema = z.object({ id: z.string() });
const fetchMock = vi.fn<typeof fetch>();

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

const failure = async (): Promise<ApiError> => {
  const result = await apiGet("/api/v2/things", schema).catch((error: unknown) => error);
  expect(result).toMatchObject({ name: "ApiError" });
  // Everything a log line could show of it.
  expect(inspect(result, { depth: null, showHidden: true })).not.toMatch(new RegExp(`${TOKEN}|${PRIVATE}`));
  return result as ApiError;
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(getAccessToken).mockResolvedValue(TOKEN);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("apiGet", () => {
  it("hands on who changed something, and keeps their name out of whatever a log could show", async () => {
    const by = { id: "b0000000-0000-4000-8000-000000000002", name: PRIVATE, username: PRIVATE };
    const lastChange = { at: "2026-12-20T09:00:00.000Z", by, byCaller: false };
    answer(409, { code: "CHANGED_SINCE_SHOWN", lastChange });
    const error = await failure();
    expect(error).toMatchObject({ code: "CHANGED_SINCE_SHOWN", status: 409 });
    expect(error.getLastChange()).toEqual(lastChange);
  });

  it("returns the checked data, asking as the signed-in person and without caching", async () => {
    answer(200, { data: { id: "1", extra: true }, meta: {} });
    await expect(apiGet("/api/v2/things", schema)).resolves.toEqual({ id: "1" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.com/api/v2/things");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", headers: { Authorization: `Bearer ${TOKEN}` } });
  });

  it("asks nothing without a token", async () => {
    vi.mocked(getAccessToken).mockResolvedValue(null);
    expect(await failure()).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, "UNAUTHORIZED"],
    [403, "PLATFORM_MODERATOR_ONLY"],
    [403, "ACCOUNT_SUSPENDED"],
    [404, "NOT_FOUND"],
    [429, "RATE_LIMITED"],
    [500, "INTERNAL_SERVER_ERROR"],
  ])("throws the API's code on %i %s", async (status, code) => {
    answer(status, { code, message: PRIVATE, meta: { path: PRIVATE } });
    expect(await failure()).toMatchObject({ status, code });
  });

  it.each([
    ["an error page", 502, `<html>${PRIVATE}</html>`],
    ["an error with no code", 500, { message: PRIVATE }],
    ["an error whose code is free text", 500, { code: PRIVATE }],
    ["a success that isn't JSON", 200, PRIVATE],
    ["a success without the envelope", 200, { id: PRIVATE }],
    ["a success with the wrong shape", 200, { data: { id: 1, note: PRIVATE } }],
    ["a success with no data", 200, { data: null }],
  ])("refuses %s", async (_name, status, body) => {
    answer(status, body);
    expect(await failure()).toMatchObject({ status, code: "UNEXPECTED_RESPONSE" });
  });

  it("says when the API can't be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed", { cause: new Error(TOKEN) }));
    expect(await failure()).toMatchObject({ status: null, code: "UNREACHABLE" });
  });

  it("gives up when the API takes too long", async () => {
    const soon = AbortSignal.timeout(10);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(soon);
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason as Error));
        }),
    );
    expect(await failure()).toMatchObject({ status: null, code: "TIMEOUT" });
    expect(timeout).toHaveBeenCalledWith(8_000);
    timeout.mockRestore();
  });
});
