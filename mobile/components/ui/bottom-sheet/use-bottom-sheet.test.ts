import { act, renderHook } from "@testing-library/react-native";
import { Animated, Dimensions, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { closeDuration, shouldDismissDrag, useBottomSheetMotion } from "./use-bottom-sheet";

type Config = Animated.TimingAnimationConfig;

/** Every animation started, with a way to let it finish. Nothing moves by itself. */
let moves: { to: unknown; config: Config; from: number; finish: () => void }[];
const last = () => moves[moves.length - 1];
const valueOf = (value: unknown) => (value as { __getValue: () => number }).__getValue();

beforeEach(() => {
  moves = [];
  jest.spyOn(Animated, "timing").mockImplementation((value, config) => {
    let stopped = false;
    return {
      start: (done?: Animated.EndCallback) =>
        moves.push({
          to: config.toValue,
          config,
          from: valueOf(value),
          finish: () => {
            if (stopped) return;
            (value as Animated.Value).setValue(config.toValue as number);
            done?.({ finished: true });
          },
        }),
      stop: () => (stopped = true),
      reset: () => undefined,
    } as unknown as Animated.CompositeAnimation;
  });
});
afterEach(() => jest.restoreAllMocks());

const layout = (height: number) => ({ nativeEvent: { layout: { height } } }) as LayoutChangeEvent;

const renderSheet = async (initial: { visible?: boolean; draggable?: boolean } = {}) => {
  const onDismiss = jest.fn();
  const onClosed = jest.fn();
  const view = await renderHook(
    ({ visible, draggable }: { visible: boolean; draggable: boolean }) =>
      useBottomSheetMotion({ visible, draggable, onDismiss, onClosed }),
    { initialProps: { visible: true, draggable: true, ...initial } },
  );
  const set = (visible: boolean, draggable = true) => act(async () => view.rerender({ visible, draggable }));
  const measure = (height: number) => act(async () => view.result.current.onLayout(layout(height)));
  return { ...view, set, measure, onDismiss, onClosed, y: () => valueOf(view.result.current.position) };
};

const openSheet = async (height = 300) => {
  const sheet = await renderSheet();
  await sheet.measure(height);
  await act(async () => last().finish());
  return sheet;
};

test("is at rest once open, and again only after a new opening, also from halfway closed", async () => {
  const sheet = await openSheet();
  expect(sheet.result.current.atRest).toBe(true);
  await sheet.set(false);
  await sheet.set(true);
  expect(sheet.result.current.atRest).toBe(false);
  await act(async () => last().finish());
  expect(sheet.result.current.atRest).toBe(true);
});

test("a second layout before the next render leaves the opening alone", async () => {
  const sheet = await renderSheet();
  const { onLayout } = sheet.result.current;
  await act(async () => onLayout(layout(300)));
  await act(async () => last().finish());
  await act(async () => onLayout(layout(300)));
  expect(sheet.y()).toBe(0);
});

/** One finger that went down at the top of the sheet and is now `y` points lower, `time` ms later. */
const touchAt = (y: number, time: number, previousY = 0, previousTime = 0) =>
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
          previousPageY: previousY,
          previousTimeStamp: previousTime,
        },
      ],
    },
  }) as unknown as GestureResponderEvent;

const drag = async ({ result }: Awaited<ReturnType<typeof renderSheet>>, distance: number, ms = 1000) => {
  const handlers = result.current.panHandlers;
  await act(async () => {
    handlers.onResponderGrant?.(touchAt(0, 0));
    handlers.onResponderMove?.(touchAt(distance, ms));
  });
  return () => act(async () => handlers.onResponderRelease?.(touchAt(distance, ms)));
};

describe("letting go", () => {
  test("keeps a short drag, dismisses a long one or a flick", () => {
    expect(shouldDismissDrag(40, 0)).toBe(false);
    expect(shouldDismissDrag(80, 0)).toBe(true);
    expect(shouldDismissDrag(20, 1)).toBe(true);
  });

  test("a flick closes at the finger's speed, a slow drag no slower than a tap", () => {
    // Easing out starts at twice the average speed: 200 points in 200 ms leaves at 2 points a millisecond.
    expect(closeDuration(200, 2)).toBe(200);
    expect(closeDuration(200, 0.1)).toBe(250);
    expect(closeDuration(200, 0)).toBe(250);
    expect(closeDuration(-10, 2)).toBe(0);
  });
});

describe("opening and closing", () => {
  test("a sheet that isn't open isn't presented, and nothing moves", async () => {
    const { result } = await renderSheet({ visible: false });
    expect(result.current.presented).toBe(false);
    expect(moves).toHaveLength(0);
  });

  test("slides up from just below the screen: its own height, once that is known", async () => {
    const { result, measure, y } = await renderSheet();
    expect(result.current.presented).toBe(true);
    expect(moves).toHaveLength(0);

    await measure(300);

    expect(last()).toMatchObject({ from: 300, to: 0 });
    await act(async () => last().finish());
    expect(y()).toBe(0);
  });

  test("slides down by its own height, and says so once it has gone", async () => {
    const { result, set, onClosed } = await openSheet(300);

    await set(false);
    expect(last()).toMatchObject({ from: 0, to: 300 });
    expect(result.current.presented).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();

    await act(async () => last().finish());
    expect(result.current.presented).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  test("content that grows while it is open changes how far it closes, and moves nothing", async () => {
    const { set, measure } = await openSheet(300);
    await measure(420);
    expect(moves).toHaveLength(1);

    await set(false);
    expect(last()).toMatchObject({ from: 0, to: 420 });
  });

  test("opened again while closing, it turns around where it is", async () => {
    const { result, set, onClosed } = await openSheet(300);
    await set(false);
    const closing = last();
    await act(async () => result.current.position.setValue(120));

    await set(true);
    expect(last()).toMatchObject({ from: 120, to: 0 });

    // The close that was cut short can't take the sheet away.
    await act(async () => closing.finish());
    expect(result.current.presented).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
  });

  test("opened again after closing, it stays out of sight until its new height is known", async () => {
    const { result, set, measure, y } = await openSheet(300);
    await set(false);
    await act(async () => last().finish());
    const before = moves.length;

    await set(true);
    expect(moves).toHaveLength(before);
    expect(y()).toBe(Dimensions.get("window").height);
    await measure(180);

    expect(result.current.presented).toBe(true);
    expect(last()).toMatchObject({ from: 180, to: 0 });
  });

  test("closed before it was measured, it stays out of sight", async () => {
    const { result, set, y } = await renderSheet();
    await set(false);
    expect(last()).toMatchObject({ from: Dimensions.get("window").height, to: Dimensions.get("window").height });

    await act(async () => last().finish());
    expect(result.current.presented).toBe(false);
    expect(y()).toBe(Dimensions.get("window").height);
  });

  test("every move runs on the UI thread", async () => {
    const sheet = await openSheet();
    await (
      await drag(sheet, 40)
    )();
    await sheet.set(false);
    expect(moves.map(({ config }) => config.useNativeDriver)).toEqual([true, true, true]);
  });
});

describe("dragging", () => {
  test("follows the finger, and the scrim clears with it", async () => {
    const sheet = await openSheet(300);
    await drag(sheet, 150);
    expect(sheet.y()).toBe(150);
    expect(valueOf(sheet.result.current.shown)).toBeCloseTo(0.5);
  });

  test("a sheet dragged shut goes on from where the finger left it", async () => {
    const sheet = await openSheet(300);
    const letGo = await drag(sheet, 100);
    sheet.onDismiss.mockImplementation(() => void sheet.rerender({ visible: false, draggable: true }));

    await letGo();

    expect(sheet.onDismiss).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ from: 100, to: 300 });
    expect(moves).toHaveLength(2);
  });

  test("a flick leaves at the speed of the finger", async () => {
    const sheet = await openSheet(300);
    const letGo = await drag(sheet, 100, 50);
    sheet.onDismiss.mockImplementation(() => void sheet.rerender({ visible: false, draggable: true }));

    await letGo();

    // 100 points in 50 ms, then the 200 that are left.
    expect(last().config.duration).toBe(200);
  });

  test("after a flick, the next close takes as long as a tap", async () => {
    const sheet = await openSheet(300);
    const letGo = await drag(sheet, 100, 50);
    sheet.onDismiss.mockImplementation(() => void sheet.rerender({ visible: false, draggable: true }));
    await letGo();
    await act(async () => last().finish());

    await sheet.set(true);
    await sheet.measure(300);
    await act(async () => last().finish());
    await sheet.set(false);
    expect(last().config.duration).toBe(250);
  });

  test("a short drag comes back up", async () => {
    const sheet = await openSheet(300);
    const letGo = await drag(sheet, 40);
    await letGo();

    expect(sheet.onDismiss).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ from: 40, to: 0 });
  });

  test("a sheet that stays open after a long drag comes back up too", async () => {
    const sheet = await openSheet(300);
    const letGo = await drag(sheet, 100);
    await letGo();

    expect(sheet.onDismiss).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ from: 100, to: 0 });
  });

  test("starts only on a sheet at rest, and only where closing is allowed", async () => {
    const claims = ({ result }: Awaited<ReturnType<typeof renderSheet>>) => {
      const handlers = result.current.panHandlers;
      handlers.onStartShouldSetResponderCapture?.(touchAt(0, 0));
      handlers.onMoveShouldSetResponderCapture?.(touchAt(20, 100));
      return handlers.onMoveShouldSetResponder?.(touchAt(20, 100));
    };
    const opening = await renderSheet();
    await opening.measure(300);
    expect(claims(opening)).toBe(false);
    await act(async () => last().finish());
    expect(claims(opening)).toBe(true);

    await opening.set(true, false);
    expect(claims(opening)).toBe(false);
  });
});
