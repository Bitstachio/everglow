import { onlineManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { usePullRefresh } from "./use-pull-refresh";

afterEach(() => onlineManager.setOnline(true));

test("spins from the pull until the refresh ends", async () => {
  let finish: () => void = () => undefined;
  const refresh = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const { result } = await renderHook(() => usePullRefresh(refresh));
  expect(result.current.refreshing).toBe(false);

  await act(async () => result.current.onRefresh());
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(result.current.refreshing).toBe(true);

  await act(async () => finish());
  expect(result.current.refreshing).toBe(false);
});

test("a refresh that fails stops the spinner too", async () => {
  const { result } = await renderHook(() => usePullRefresh(() => Promise.reject(new Error("boom"))));
  await act(async () => result.current.onRefresh());
  expect(result.current.refreshing).toBe(false);
});

test("offline, a pull doesn't spin until the network is back, nor start again when it is", async () => {
  onlineManager.setOnline(false);
  const { result } = await renderHook(() => usePullRefresh(() => new Promise(() => undefined)));
  await act(async () => result.current.onRefresh());
  expect(result.current.refreshing).toBe(false);

  await act(async () => onlineManager.setOnline(true));
  expect(result.current.refreshing).toBe(false);
});
