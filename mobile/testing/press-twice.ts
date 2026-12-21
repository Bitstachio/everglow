import { act, fireEvent } from "@testing-library/react-native";

/**
 * Two taps that both land before React has drawn the first one, as on a busy
 * phone. `userEvent` waits between taps, so the second meets a disabled button.
 */
export const pressTwice = (element: Parameters<typeof fireEvent.press>[0]) =>
  act(async () => {
    void fireEvent.press(element);
    void fireEvent.press(element);
  });
