import { ThemedText } from "@/components/ui/themed-text";
import { render, screen, userEvent } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BottomSheet } from "./bottom-sheet";

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const renderSheet = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={initialMetrics}>{ui}</SafeAreaProvider>);

test("task sheet shows the title, close, and grabber", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
      <ThemedText>Sheet body</ThemedText>
    </BottomSheet>,
  );
  expect(screen.getByRole("header", { name: "Filter" })).toBeOnTheScreen();
  expect(screen.getByText("Sheet body")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Close" })).toBeOnTheScreen();
  expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(2);
});

test("confirm sheet has no close button", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Delete 3 photos?">
      <ThemedText>This cannot be undone.</ThemedText>
    </BottomSheet>,
  );
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeOnTheScreen();
  expect(screen.getByText("This cannot be undone.")).toBeOnTheScreen();
});

test("action sheet has no close button", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="action" accessibilityLabel="Event actions">
      <ThemedText>Leave the event</ThemedText>
    </BottomSheet>,
  );
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeOnTheScreen();
  expect(screen.getByText("Leave the event")).toBeOnTheScreen();
});

test("hides content when not visible", async () => {
  await renderSheet(
    <BottomSheet visible={false} onClose={jest.fn()} kind="task" title="Filter">
      <ThemedText>Sheet body</ThemedText>
    </BottomSheet>,
  );
  expect(screen.queryByText("Filter")).not.toBeOnTheScreen();
  expect(screen.queryByText("Sheet body")).not.toBeOnTheScreen();
});

test("scrim, grabber, and close all dismiss a task sheet", async () => {
  const onClose = jest.fn();
  await renderSheet(
    <BottomSheet
      visible
      onClose={onClose}
      kind="task"
      title="Filter"
      dismissAccessibilityLabel="Dismiss sheet"
      closeAccessibilityLabel="Close sheet"
    >
      <ThemedText>Sheet body</ThemedText>
    </BottomSheet>,
  );
  const user = userEvent.setup();
  const [scrim, grabber] = screen.getAllByRole("button", { name: "Dismiss sheet" });
  await user.press(scrim);
  await user.press(grabber);
  await user.press(screen.getByRole("button", { name: "Close sheet" }));
  expect(onClose).toHaveBeenCalledTimes(3);
});

test("blocks every dismiss path while an action is running", async () => {
  const onClose = jest.fn();
  await renderSheet(
    <BottomSheet visible onClose={onClose} kind="task" title="Filter" dismissible={false}>
      <ThemedText>Sheet body</ThemedText>
    </BottomSheet>,
  );
  const user = userEvent.setup();
  for (const button of screen.getAllByRole("button")) await user.press(button);
  expect(onClose).not.toHaveBeenCalled();
});

test("onBack sits left of the title and does not close", async () => {
  const onBack = jest.fn();
  const onClose = jest.fn();
  await renderSheet(
    <BottomSheet
      visible
      onClose={onClose}
      onBack={onBack}
      kind="task"
      title="Added by"
      backAccessibilityLabel="Back to filters"
      closeAccessibilityLabel="Close sheet"
    >
      <ThemedText>Sheet body</ThemedText>
    </BottomSheet>,
  );
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Back to filters" }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: "Close sheet" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
