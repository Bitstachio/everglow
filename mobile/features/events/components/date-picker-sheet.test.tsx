import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { galleryWindow } from "../lib/new-event";
import { DatePickerSheet } from "./date-picker-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

test("blocks sheet dismissal while a date change is saving", async () => {
  const onClose = jest.fn();
  await renderWithI18n(
    <DatePickerSheet
      visible
      onClose={onClose}
      edge="When it happens"
      day={new Date(2026, 10, 7)}
      latest={new Date(2027, 0, 31)}
      windowFor={(picked) => galleryWindow(picked, 7)}
      setLabel={(day) => `Move to ${day}`}
      onSet={jest.fn()}
      isSetting
    />,
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
      ),
    },
  );

  const dismissButtons = screen.getAllByRole("button", { name: "Dismiss" });
  expect(dismissButtons).toHaveLength(2);
  for (const button of dismissButtons) {
    expect(button).toBeDisabled();
    await userEvent.setup().press(button);
  }
  expect(onClose).not.toHaveBeenCalled();
});
