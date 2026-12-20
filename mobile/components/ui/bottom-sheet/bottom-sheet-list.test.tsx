import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Dimensions, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BottomSheet } from "./bottom-sheet";

const initialMetrics = {
  frame: { x: 0, y: 0, width: 320, height: 568 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const renderSheet = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={initialMetrics}>{ui}</SafeAreaProvider>);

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
