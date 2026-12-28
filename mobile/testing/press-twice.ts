import { act, type fireEvent } from "@testing-library/react-native";

type PressTarget = Parameters<typeof fireEvent.press>[0];
type PressHandler = () => void;
type Fiber = { memoizedProps?: Record<string, unknown> | null; return?: Fiber | null; type?: unknown };

const findPressHandler = (node: PressTarget | null): PressHandler | null => {
  for (let current: PressTarget | null = node; current; current = current.parent as PressTarget | null) {
    if (typeof current.props?.onPress === "function") return current.props.onPress as PressHandler;
    let fiber = (current as unknown as { unstable_fiber?: Fiber | null }).unstable_fiber ?? null;
    while (fiber) {
      if (typeof fiber.memoizedProps?.onPress === "function") {
        return fiber.memoizedProps.onPress as PressHandler;
      }
      fiber = fiber.return && typeof fiber.return.type !== "string" ? fiber.return : null;
    }
  }
  return null;
};

/**
 * Two taps that both land before React has drawn the first one, as on a busy
 * phone. `userEvent` waits between taps, so the second meets a disabled button.
 * Invokes `onPress` twice inside a single `act()` because RNTL v14's async
 * `fireEvent.press` starts its own `act()` per call and overlaps when unawaited.
 */
export const pressTwice = (element: PressTarget) =>
  act(async () => {
    if (element.props?.disabled || element.props?.accessibilityState?.disabled) return;
    const onPress = findPressHandler(element);
    if (!onPress) return;
    onPress();
    onPress();
  });
