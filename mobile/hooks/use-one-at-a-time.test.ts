import { renderHook } from "@testing-library/react-native";
import { useOneAtATime } from "./use-one-at-a-time";

test("a second start waits for the first to finish", async () => {
  const { result } = await renderHook(() => useOneAtATime());
  const { start, finish } = result.current;

  expect(start()).toBe(true);
  expect(start()).toBe(false);
  finish();
  expect(start()).toBe(true);
});
