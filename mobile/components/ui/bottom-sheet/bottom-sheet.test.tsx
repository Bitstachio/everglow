import { fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Dimensions, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BottomSheet } from "./bottom-sheet";

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const renderSheet = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={initialMetrics}>{ui}</SafeAreaProvider>);

test("task sheet shows the title and grabber, and no close button", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  expect(screen.getByRole("header", { name: "Filter" })).toBeOnTheScreen();
  expect(screen.getByText("Sheet body")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeOnTheScreen();
  expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(2);
});

test("confirm sheet has no close button", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Delete 3 photos?">
      <Text>This cannot be undone.</Text>
    </BottomSheet>,
  );
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeOnTheScreen();
  expect(screen.getByText("This cannot be undone.")).toBeOnTheScreen();
});

test("action sheet has no close button", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="action" accessibilityLabel="Event actions">
      <Text>Leave the event</Text>
    </BottomSheet>,
  );
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeOnTheScreen();
  expect(screen.getByText("Leave the event")).toBeOnTheScreen();
});

test("hides content when not visible", async () => {
  await renderSheet(
    <BottomSheet visible={false} onClose={jest.fn()} kind="task" title="Filter">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  expect(screen.queryByText("Filter")).not.toBeOnTheScreen();
  expect(screen.queryByText("Sheet body")).not.toBeOnTheScreen();
});

test("scrim and grabber dismiss a task sheet", async () => {
  const onClose = jest.fn();
  await renderSheet(
    <BottomSheet visible onClose={onClose} kind="task" title="Filter" dismissAccessibilityLabel="Dismiss sheet">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  const user = userEvent.setup();
  const [scrim, grabber] = screen.getAllByRole("button", { name: "Dismiss sheet" });
  await user.press(scrim);
  await user.press(grabber);
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("blocks every dismiss path while an action is running", async () => {
  const onClose = jest.fn();
  await renderSheet(
    <BottomSheet visible onClose={onClose} kind="task" title="Filter" dismissible={false}>
      <Text>Sheet body</Text>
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
      dismissAccessibilityLabel="Dismiss sheet"
    >
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Back to filters" }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  const [scrim] = screen.getAllByRole("button", { name: "Dismiss sheet" });
  await user.press(scrim);
  expect(onClose).toHaveBeenCalledTimes(1);
});

describe("a task sheet with a list", () => {
  const window = Dimensions.get("window");
  afterEach(() => Dimensions.set({ window }));

  const renderList = (height: number, onClose = jest.fn()) => {
    Dimensions.set({ window: { width: 320, height, scale: 2, fontScale: 1 } });
    return renderSheet(
      <BottomSheet visible onClose={onClose} kind="task" title="Time zone" hasList>
        <Text>Places</Text>
      </BottomSheet>,
    );
  };
  const maxHeight = () => screen.getByTestId("sheet-list-body").props.style.maxHeight as number;

  test.each([568, 667, 844])("leaves room for the handle, the title and the screen behind at %i", async (height) => {
    await renderList(height);
    // The handle and the gaps take 84, the title 28.
    expect(maxHeight() + 84 + 28).toBeLessThanOrEqual(height * 0.9);
  });

  test("gives way to a title that large text wraps", async () => {
    await renderList(568);
    const before = maxHeight();
    await fireEvent(screen.getByRole("header", { name: "Time zone" }), "layout", {
      nativeEvent: { layout: { height: 88 } },
    });
    expect(maxHeight()).toBe(before - 60);
  });

  test("system back closes it, and the header has no back button", async () => {
    const onClose = jest.fn();
    await renderSheet(
      <BottomSheet testID="sheet" visible onClose={onClose} kind="task" title="Time zone" hasList>
        <Text>Places</Text>
      </BottomSheet>,
    );
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    await fireEvent(screen.getByTestId("sheet"), "requestClose");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
