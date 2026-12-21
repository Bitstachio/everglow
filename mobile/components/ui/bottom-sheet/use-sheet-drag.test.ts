import { act, renderHook } from "@testing-library/react-native";
import { Animated, type GestureResponderEvent } from "react-native";
import { shouldDismissDrag, useSheetDrag } from "./use-sheet-drag";

afterEach(() => {
  jest.restoreAllMocks();
});

test("keeps a short drag", () => {
  expect(shouldDismissDrag(40, 0)).toBe(false);
});

test("dismisses a long drag", () => {
  expect(shouldDismissDrag(80, 0)).toBe(true);
});

test("dismisses a flick", () => {
  expect(shouldDismissDrag(20, 1)).toBe(true);
});

/** One finger that went down at the top of the sheet and is now `y` points lower. */
const touchAt = (y: number, time: number) =>
  ({
    nativeEvent: { touches: [{}] },
    touchHistory: {
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: time,
      numberActiveTouches: 1,
      touchBank: [
        {
          touchActive: true,
          startPageX: 0,
          startPageY: 0,
          startTimeStamp: 0,
          currentPageX: 0,
          currentPageY: y,
          currentTimeStamp: time,
          previousPageX: 0,
          previousPageY: 0,
          previousTimeStamp: 0,
        },
      ],
    },
  }) as unknown as GestureResponderEvent;

const dragTo = async (distance: number) => {
  const setValue = jest.spyOn(Animated.Value.prototype, "setValue");
  const spring = jest.spyOn(Animated, "spring");
  const onDismiss = jest.fn();
  const { result } = await renderHook(() => useSheetDrag(onDismiss, true));
  await act(async () => {
    result.current.panHandlers?.onResponderGrant?.(touchAt(0, 0));
    result.current.panHandlers?.onResponderMove?.(touchAt(distance, 1000));
    result.current.panHandlers?.onResponderRelease?.(touchAt(distance, 1000));
  });
  return { setValue, spring, onDismiss };
};

test("a sheet dragged shut doesn't jump back up before it closes", async () => {
  const { setValue, onDismiss } = await dragTo(100);
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(setValue.mock.calls).toEqual([[100]]);
});

test("a short drag springs back on the UI thread", async () => {
  const { spring, onDismiss } = await dragTo(40);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(spring).toHaveBeenCalledTimes(1);
  expect(spring.mock.calls[0][1]).toMatchObject({ toValue: 0, useNativeDriver: true });
});
