import { act, renderHook } from "@testing-library/react-native";
import { Alert } from "react-native";
import { runAccountCleared } from "@/lib/account-cleared";
import { createApiError } from "@/lib/api/errors";
import { useTellIfLeft } from "./use-tell-if-left";

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const down = createApiError("down", { status: 500 });
const words = { title: "Couldn’t save it", body: "Try again." };

beforeEach(() => alert.mockClear());

/** Starts a request on a page, and hands back what ends it. */
const start = async (messageFor: Parameters<ReturnType<typeof useTellIfLeft>>[1] = () => words) => {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const request = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  const { result, unmount } = await renderHook(() => useTellIfLeft());
  return { outcome: result.current(request, messageFor), resolve, reject, leave: () => act(async () => unmount()) };
};

test("while the page is there, the failure is the page's to show", async () => {
  const { outcome, reject } = await start();
  reject(down);
  await expect(outcome).rejects.toBe(down);
  expect(alert).not.toHaveBeenCalled();
});

test("after leaving, one message says it", async () => {
  const { outcome, reject, leave } = await start();
  await leave();
  reject(down);
  await expect(outcome).resolves.toBe(false);
  expect(alert.mock.calls).toEqual([[words.title, words.body]]);
});

test("a request that works says nothing", async () => {
  const { outcome, resolve, leave } = await start();
  await leave();
  resolve();
  await expect(outcome).resolves.toBe(true);
  expect(alert).not.toHaveBeenCalled();
});

test("nothing is said when there is nothing to tell", async () => {
  const { outcome, reject, leave } = await start(() => null);
  await leave();
  reject(down);
  await expect(outcome).resolves.toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test.each(["signedOut", "sessionExpired"] as const)("nothing once this phone is %s", async (reason) => {
  const { outcome, reject, leave } = await start();
  await leave();
  runAccountCleared(reason);
  reject(down);
  await expect(outcome).resolves.toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test.each([
  [401, "UNAUTHORIZED"],
  [403, "ACCOUNT_SUSPENDED"],
  [401, "ACCOUNT_DELETION_IN_PROGRESS"],
  [401, "ACCOUNT_DELETED"],
])("nothing when the session is over (%s %s)", async (status, code) => {
  const { outcome, reject, leave } = await start();
  await leave();
  reject(createApiError("no", { status, code }));
  await expect(outcome).resolves.toBe(false);
  expect(alert).not.toHaveBeenCalled();
});
