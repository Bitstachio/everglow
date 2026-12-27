import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { EditEventTextValues } from "../types";
import { EventTextSheet } from "./event-text-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const SheetHarness = ({ onClose, isSubmitting }: { onClose: () => void; isSubmitting: boolean }) => {
  const form = useForm<EditEventTextValues>({ defaultValues: { text: "Weekend meetup" } });
  return (
    <EventTextSheet
      testID="edit-event-name-sheet"
      visible
      onClose={onClose}
      title="Event name"
      placeholder="Name"
      accessibilityLabel="Event name"
      saveLabel="Save"
      maxLength={100}
      maxLines={3}
      control={form.control}
      isDirty
      isSubmitting={isSubmitting}
      onSave={jest.fn()}
    />
  );
};

test("blocks sheet dismissal while the event text is saving", async () => {
  const onClose = jest.fn();
  await renderWithI18n(<SheetHarness onClose={onClose} isSubmitting />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

  const dismissButtons = screen.getAllByRole("button", { name: "Dismiss" });
  expect(dismissButtons).toHaveLength(2);
  for (const button of dismissButtons) {
    expect(button).toBeDisabled();
    await userEvent.setup().press(button);
  }
  expect(onClose).not.toHaveBeenCalled();
});
