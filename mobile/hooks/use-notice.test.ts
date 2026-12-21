import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { NOTICE_MS, useNotice } from "./use-notice";

const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => {});

beforeEach(() => {
  jest.useFakeTimers();
  announce.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

test("a notice is read out, and goes away by itself", async () => {
  const { result } = await renderHook(useNotice);
  expect(result.current.notice).toBeNull();

  await act(async () => result.current.showNotice("Grace is blocked"));
  expect(result.current.notice).toBe("Grace is blocked");
  expect(announce).toHaveBeenCalledWith("Grace is blocked", { queue: true });

  await act(async () => jest.advanceTimersByTime(NOTICE_MS));
  expect(result.current.notice).toBeNull();
});

test("a new notice gets its own full time", async () => {
  const { result } = await renderHook(useNotice);
  await act(async () => result.current.showNotice("First"));
  await act(async () => jest.advanceTimersByTime(NOTICE_MS - 1));
  await act(async () => result.current.showNotice("Second"));
  await act(async () => jest.advanceTimersByTime(NOTICE_MS - 1));
  expect(result.current.notice).toBe("Second");
  await act(async () => jest.advanceTimersByTime(1));
  expect(result.current.notice).toBeNull();
});
