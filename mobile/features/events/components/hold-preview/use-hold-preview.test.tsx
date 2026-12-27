import "../../testing/native-mocks";
import { act, renderHook } from "@testing-library/react-native";
import type { View } from "react-native";
import type { Square } from "../../lib/hold-preview";
import { useHoldPreview } from "./use-hold-preview";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => false }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

test.each([
  { closed: false, hides: true },
  { closed: true, hides: false },
])("a picture that is late, closed before it came ($closed): the photo leaves the grid ($hides)", async (row) => {
  let measured: ((square: Square) => void) | undefined;
  const tile = {
    measure: (then: (square: Square) => void) => {
      measured = then;
    },
    show: jest.fn(),
  };
  const { result } = await renderHook(() => useHoldPreview({ photoId: "photo-1", tile, onClosed: jest.fn() }));
  result.current.overlay.current = {
    measureInWindow: (then: (x: number, y: number, width: number, height: number) => void) => then(0, 0, 390, 844),
  } as View;
  await act(async () => {
    measured?.({ x: 130, y: 300, size: 125 });
    result.current.onOptionsHeight(280);
  });
  await wait(30);
  if (row.closed) await act(async () => result.current.close());
  await wait(130);
  expect(tile.show.mock.calls.some(([shown]) => shown === false)).toBe(row.hides);
});
