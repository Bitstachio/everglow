import { act, renderHook, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { useScreenReader } from "./use-screen-reader";

test("reads the system setting and follows changes", async () => {
  let listener: (enabled: boolean) => void = () => undefined;
  jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation((_event, handler) => {
    listener = handler as unknown as (enabled: boolean) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>;
  });

  const { result } = await renderHook(() => useScreenReader());
  await waitFor(() => expect(result.current).toBe(true));

  await act(async () => listener(false));
  expect(result.current).toBe(false);
});
