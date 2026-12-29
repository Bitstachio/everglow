import { createApiError, createConnectionError, toApiError } from "@/lib/api/errors";
import { makeQueryClient } from "./client";

const refusal = (status: number, retryAfterSeconds?: number) =>
  createApiError("No", { status, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) });

/** A read that always fails with `error`, through the app's own client. Counts the requests it makes. */
const failingRead = (error: Error) => {
  const client = makeQueryClient();
  const request = jest.fn().mockRejectedValue(error);
  const result = client.fetchQuery({ queryKey: ["read"], queryFn: request }).catch((caught: unknown) => caught);
  return { client, request, result };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test.each([400, 401, 403, 404, 409, 422])("takes a %i as the final answer", async (status) => {
  const error = refusal(status);
  const { client, request, result } = failingRead(error);

  await jest.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(result).resolves.toBe(error);
  client.clear();
});

test("doesn't ask again after a request nothing answered in time", async () => {
  // What axios rejects with after the client's `timeout`.
  const error = toApiError({ request: {}, code: "ECONNABORTED", message: "timeout of 10000ms exceeded" });
  const { client, request, result } = failingRead(error);

  await jest.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(result).resolves.toBe(error);
  client.clear();
});

test.each([
  ["a lost connection", createConnectionError(new Error("offline"))],
  ["a timeout (408)", refusal(408)],
  ["a server error (500)", refusal(500)],
  ["a gateway error (503)", refusal(503)],
  ["an error of its own", new Error("broken")],
])("tries again after %s, 1 and then 2 seconds later", async (_name, error) => {
  const { client, request, result } = failingRead(error);

  await jest.advanceTimersByTimeAsync(999);
  expect(request).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(1999);
  expect(request).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(3);

  await expect(result).resolves.toBe(error);
  client.clear();
});

test("waits as long as a rate limit asks before it tries again", async () => {
  const { client, request } = failingRead(refusal(429, 7));

  await jest.advanceTimersByTimeAsync(6_999);
  expect(request).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(2);
  client.clear();
});

test("shows a rate limit at once when the wait is longer than 10 seconds", async () => {
  const error = refusal(429, 11);
  const { client, request, result } = failingRead(error);

  await jest.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(result).resolves.toBe(error);
  client.clear();
});

test("tries again after the usual pause when a rate limit names no time", async () => {
  const { client, request } = failingRead(refusal(429));

  await jest.advanceTimersByTimeAsync(1_000);
  expect(request).toHaveBeenCalledTimes(2);
  client.clear();
});
