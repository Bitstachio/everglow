import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { EditDisplayNameValues } from "../types";
import { DisplayNameSheet } from "./display-name-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const SheetHarness = ({ onClose, onSubmit }: { onClose: () => void; onSubmit: () => Promise<void> }) => {
  const form = useForm<EditDisplayNameValues>({ defaultValues: { name: "Ada" } });
  return <DisplayNameSheet visible onClose={onClose} form={form} onSave={form.handleSubmit(onSubmit)} />;
};

test("blocks sheet dismissal while the display name is saving", async () => {
  const onClose = jest.fn();
  let finish: () => void = () => undefined;
  const onSubmit = () =>
    new Promise<void>((resolve) => {
      finish = resolve;
    });

  await renderWithI18n(<SheetHarness onClose={onClose} onSubmit={onSubmit} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>{children}</SafeAreaProvider>
    ),
  });

  const user = userEvent.setup();
  await user.paste(screen.getByDisplayValue("Ada"), "Ada Lovelace");
  await user.press(screen.getByRole("button", { name: "Save" }));

  const dismissButtons = screen.getAllByRole("button", { name: "Dismiss" });
  expect(dismissButtons).toHaveLength(2);
  for (const button of dismissButtons) {
    expect(button).toBeDisabled();
    await user.press(button);
  }
  expect(onClose).not.toHaveBeenCalled();

  finish();
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Dismiss" })[0]).toBeEnabled());
});
