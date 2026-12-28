import { QueryClient } from "@tanstack/react-query";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { eventsKeys } from "./keys";
import { readRemembering } from "./refusals";

jest.mock("@/lib/api/generated/client.gen", () => ({ client: { getConfig: () => ({}) } }));

const refusal = (status: number, code: string) => createApiError("Refused", { status, code });
const FORBIDDEN = refusal(403, "FORBIDDEN");

const setUp = () => {
  const client = new QueryClient();
  const read = async (answer: Promise<unknown>, { what = "event" as "event" | "photos", cancelled = false } = {}) => {
    const abort = new AbortController();
    if (cancelled) abort.abort();
    await readRemembering(client, what, "event-1", abort.signal, answer).catch(() => {});
  };
  const refused = (what: "event" | "photos" = "event") =>
    client.getQueryData(eventsKeys.refused(what, "event-1")) === true;
  return { client, read, refused };
};

test.each([
  ["no answer", createConnectionError(new Error("Network request failed")), FORBIDDEN],
  ["a server error", createApiError("Server error", { status: 500 }), FORBIDDEN],
  ["too many requests", createApiError("Slow down", { status: 429 }), FORBIDDEN],
  ["no answer, for any account", createConnectionError(null), refusal(403, "ACCOUNT_SUSPENDED")],
])("a refusal stands through %s, until the API answers with it", async (_what, next, first) => {
  const { read, refused } = setUp();
  await read(Promise.reject(first));
  await read(Promise.reject(next));
  expect(refused()).toBe(true);

  await read(Promise.resolve("the event"));
  expect(refused()).toBe(false);
});

test.each([
  ["an expired login", refusal(401, "UNAUTHORIZED")],
  ["a 404 that isn't the API's", createApiError("Not found", { status: 404 })],
])("%s is no refusal of the event", async (_what, error) => {
  const { read, refused } = setUp();
  await read(Promise.reject(error));
  expect(refused()).toBe(false);
});

test("a cancelled read changes nothing, whatever it brought", async () => {
  const { read, refused } = setUp();
  await read(Promise.reject(FORBIDDEN), { cancelled: true });
  expect(refused()).toBe(false);

  await read(Promise.reject(FORBIDDEN));
  await read(Promise.resolve("the event"), { cancelled: true });
  expect(refused()).toBe(true);
});

test("an event and its photos are refused apart, and signing out forgets both", async () => {
  const { client, read, refused } = setUp();
  await read(Promise.reject(FORBIDDEN), { what: "photos" });
  expect([refused("event"), refused("photos")]).toEqual([false, true]);

  client.clear();
  expect(refused("photos")).toBe(false);
});
