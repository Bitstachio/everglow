import { act, renderHook, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { useReduceMotion } from "./use-reduce-motion";

let change: (enabled: boolean) => void = () => undefined;
const remove = jest.fn();
let read: jest.SpyInstance;

beforeEach(() => {
  remove.mockClear();
  read = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockClear().mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation((_event, handler) => {
    change = handler as unknown as (enabled: boolean) => void;
    return { remove } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

const renderCounted = () => {
  const seen: boolean[] = [];
  return renderHook(() => seen.push(useReduceMotion())).then((view) => ({ ...view, seen }));
};

test("reads the system setting and follows changes", async () => {
  const { result } = await renderHook(() => useReduceMotion());
  await waitFor(() => expect(result.current).toBe(true));

  await act(async () => change(false));
  expect(result.current).toBe(false);
});

test("what mounts later has the right answer from its first render", async () => {
  const first = await renderHook(() => useReduceMotion());
  await waitFor(() => expect(first.result.current).toBe(true));

  const { seen } = await renderCounted();
  expect(seen).toEqual([true]);

  // Even after a moment when nothing on screen asked.
  await first.unmount();
  const { seen: seenLater } = await renderCounted();
  expect(seenLater[0]).toBe(true);
});

test("asks the system once, however many components ask", async () => {
  const views = [await renderCounted(), await renderCounted(), await renderCounted()];
  expect(read).toHaveBeenCalledTimes(1);

  for (const { unmount } of views) await unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});
