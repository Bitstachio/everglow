import { createApiError, createConnectionError, createSignInCheckError } from "@/lib/api/errors";
import { onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { useLoadFailure } from "./use-load-failure";

const loaded = { isPending: false, isError: false, error: null, fetchStatus: "idle" as const };
const failed = (error: unknown) => ({ ...loaded, isError: true, error });

afterEach(() => onlineManager.setOnline(true));

test("nothing failed while loading or loaded", async () => {
  const { result } = await renderHook(() => useLoadFailure(loaded));
  expect(result.current).toBeNull();
  const pending = await renderHook(() => useLoadFailure({ ...loaded, isPending: true, fetchStatus: "fetching" }));
  expect(pending.result.current).toBeNull();
});

test("an API error is a failure with its message", async () => {
  const { result } = await renderHook(() => useLoadFailure(failed(createApiError("x", { status: 500 }))));
  expect(result.current).toEqual({ refused: false, offline: false, message: "Something went wrong. Try again." });
});

test("an error that isn't from the API shows the generic message", async () => {
  const { result } = await renderHook(() => useLoadFailure(failed(new Error("x"))));
  expect(result.current).toEqual({ refused: false, offline: false, message: "Something went wrong. Try again." });
});

test.each([
  ["no answer", createConnectionError(new Error("x"))],
  ["a 502", createApiError("x", { status: 502 })],
  ["a 503", createApiError("x", { status: 503 })],
  ["a 504", createApiError("x", { status: 504 })],
])("after %s Everglow can't be reached; offline is only a phone without a network", async (_what, error) => {
  const { result } = await renderHook(() => useLoadFailure(failed(error)));
  expect(result.current).toEqual({
    refused: false,
    offline: false,
    message: "Can’t reach Everglow. Try again in a moment.",
  });
  await act(async () => onlineManager.setOnline(false));
  expect(result.current?.offline).toBe(true);
});

test("a login that can't be checked says so, not that the phone is offline", async () => {
  const { result } = await renderHook(() => useLoadFailure(failed(createSignInCheckError(new Error("x")))));
  expect(result.current).toEqual({
    refused: false,
    offline: false,
    message: expect.stringMatching(/check your sign-in/),
  });
});

test.each([403, 404])("a %i is refused, whatever the network does since", async (status) => {
  const { result } = await renderHook(() => useLoadFailure(failed(createApiError("x", { status }))));
  expect(result.current).toMatchObject({ refused: true, offline: false });
  await act(async () => onlineManager.setOnline(false));
  expect(result.current).toMatchObject({ refused: true, offline: false });
});

test("a first load paused for the network is offline instead of loading forever", async () => {
  onlineManager.setOnline(false);
  const { result } = await renderHook(() => useLoadFailure({ ...loaded, isPending: true, fetchStatus: "paused" }));
  expect(result.current?.offline).toBe(true);
});

test("any error while the phone has no network is offline", async () => {
  onlineManager.setOnline(false);
  const { result } = await renderHook(() => useLoadFailure(failed(new Error("x"))));
  expect(result.current?.offline).toBe(true);
});

test("a screen that still has content shows no failure", async () => {
  const { result } = await renderHook(() => useLoadFailure(failed(new Error("x")), true));
  expect(result.current).toBeNull();
});

test("with several queries, the first that failed decides", async () => {
  const { result } = await renderHook(() =>
    useLoadFailure([loaded, failed(createApiError("x", { status: 500 })), failed(createConnectionError(null))]),
  );
  expect(result.current).toEqual({ refused: false, offline: false, message: "Something went wrong. Try again." });
  const paused = await renderHook(() =>
    useLoadFailure([loaded, { ...loaded, isPending: true, fetchStatus: "paused" }]),
  );
  expect(paused.result.current?.offline).toBe(true);
});
