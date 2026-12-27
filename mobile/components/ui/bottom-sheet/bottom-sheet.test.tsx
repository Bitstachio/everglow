import { act, fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Animated, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DialogCard } from "../dialog-card";
import { settleSheet } from "@/testing/settle-sheet";
import { BottomSheet } from "./bottom-sheet";

const mockNavBarStack: string[] = [];
jest.mock("expo-navigation-bar", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    NavigationBar: ({ style }: { style?: string }) => {
      useEffect(() => {
        if (!style) return;
        mockNavBarStack.push(style);
        return () => {
          const index = mockNavBarStack.lastIndexOf(style);
          if (index !== -1) mockNavBarStack.splice(index, 1);
        };
      }, [style]);
      return null;
    },
  };
});

beforeEach(() => {
  mockNavBarStack.length = 0;
});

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

test("the grabber is a full tap target and changes under a finger", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  const [, grabber] = screen.getAllByRole("button", { name: "Dismiss" });
  const classes = String(grabber.props.className).split(" ");
  // The space above the bar belongs to the button.
  expect(classes).toEqual(expect.arrayContaining(["pt-6", "pb-3"]));
  expect(grabber.props.hitSlop).toEqual({ top: 10 });
  expect(classes).toContainEqual(expect.stringMatching(/^active:/));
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

test.each([
  { waitsToSettle: true, early: 0 },
  { waitsToSettle: false, early: 1 },
])("a tap while it slides up counts $early times (waitsToSettle: $waitsToSettle)", async ({ waitsToSettle, early }) => {
  const onPress = jest.fn();
  await renderSheet(
    <BottomSheet
      visible
      testID="question"
      onClose={jest.fn()}
      kind="confirm"
      accessibilityLabel="Delete it?"
      waitsToSettle={waitsToSettle}
    >
      <Text accessibilityRole="button" onPress={onPress}>
        Delete
      </Text>
    </BottomSheet>,
  );
  await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
  expect(onPress).toHaveBeenCalledTimes(early);
  await settleSheet("question");
  await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
  expect(onPress).toHaveBeenCalledTimes(early + 1);
});

describe("content taller than the sheet may be", () => {
  const renderBody = async (content: number) => {
    await renderSheet(
      <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
        <Text>Sheet body</Text>
      </BottomSheet>,
    );
    const body = screen.getByTestId("sheet-body");
    await fireEvent(body, "layout", { nativeEvent: { layout: { height: 400 } } });
    await fireEvent(body, "contentSizeChange", 358, content);
  };
  /** Whether a finger going down the sheet's body, rather than its top, takes the sheet with it. */
  const bodyDrags = () => screen.getByTestId("sheet-surface").props.onMoveShouldSetResponder !== undefined;

  test("scrolls, and only the top of the sheet drags", async () => {
    await renderBody(700);
    expect(screen.getByTestId("sheet-body")).toHaveProp("scrollEnabled", true);
    expect(bodyDrags()).toBe(false);
  });

  test("content that fits doesn't scroll, and the sheet drags from anywhere", async () => {
    await renderBody(400);
    expect(screen.getByTestId("sheet-body")).toHaveProp("scrollEnabled", false);
    expect(bodyDrags()).toBe(true);
  });

  // Otherwise Android moves the content to another view each time this changes, and a text field in it loses the keyboard.
  test("the sheet holds its content itself, whether the content fits or scrolls", async () => {
    await renderBody(400);
    const body = screen.getByTestId("sheet-body");
    for (const content of [400, 700, 400]) {
      await fireEvent(body, "contentSizeChange", 358, content);
      expect(bodyDrags()).toBe(content === 400);
      expect(screen.getByTestId("sheet-surface")).toHaveProp("collapsable", false);
    }
  });
});

describe("the footer", () => {
  const renderWithFooter = async (content: number) => {
    await renderSheet(
      <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter" footer={<Text>Apply</Text>}>
        <Text>Sheet body</Text>
      </BottomSheet>,
    );
    const body = screen.getByTestId("sheet-body");
    await fireEvent(body, "layout", { nativeEvent: { layout: { height: 400 } } });
    await fireEvent(body, "contentSizeChange", 358, content);
    return body;
  };
  const moreBelow = () => screen.queryByTestId("sheet-more-below");

  test("stays out of the part that scrolls", async () => {
    const body = await renderWithFooter(700);
    expect(within(body).getByText("Sheet body")).toBeOnTheScreen();
    expect(within(body).queryByText("Apply")).toBeNull();
    expect(screen.getByText("Apply")).toBeOnTheScreen();
  });

  test("shows that there is more until the body is at its end", async () => {
    const body = await renderWithFooter(700);
    expect(moreBelow()).toBeOnTheScreen();
    await fireEvent.scroll(body, { nativeEvent: { contentOffset: { x: 0, y: 300 } } });
    expect(moreBelow()).toBeNull();
  });

  test("holds the buttons a dialog brings, and lets them go with it", async () => {
    const sheet = (dialog: boolean) => (
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Leave the event?">
          {dialog ? <DialogCard title="Leave the event?" actions={<Text>Leave</Text>} /> : <Text>Menu</Text>}
        </BottomSheet>
      </SafeAreaProvider>
    );
    const { rerender } = await render(sheet(true));
    expect(within(screen.getByTestId("sheet-footer")).getByText("Leave")).toBeOnTheScreen();
    expect(within(screen.getByTestId("sheet-body")).queryByText("Leave")).toBeNull();
    await rerender(sheet(false));
    expect(screen.queryByTestId("sheet-footer")).toBeNull();
  });

  test("a dialog outside a sheet keeps its buttons", async () => {
    await render(<DialogCard title="Leave the event?" actions={<Text>Leave</Text>} />);
    expect(screen.getByText("Leave")).toBeOnTheScreen();
  });

  test("shows nothing more when everything fits", async () => {
    await renderWithFooter(400);
    expect(moreBelow()).toBeNull();
  });
});

test("a nested step has its own list, so only the top of the sheet drags", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} onBack={jest.fn()} kind="task" title="Added by">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  expect(screen.getByTestId("sheet-surface").props.onMoveShouldSetResponder).toBeUndefined();
});

test("a nested step and the first one each start at their top", async () => {
  const sheet = (onBack?: () => void) => (
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <BottomSheet visible onClose={jest.fn()} onBack={onBack} kind="task" title="Filter" footer={<Text>Done</Text>}>
        <Text>Sheet body</Text>
      </BottomSheet>
    </SafeAreaProvider>
  );
  const measure = async () => {
    await fireEvent(screen.getByTestId("sheet-body"), "layout", { nativeEvent: { layout: { height: 400 } } });
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 358, 700);
  };
  const { rerender } = await render(sheet(jest.fn()));
  await measure();
  await fireEvent.scroll(screen.getByTestId("sheet-body"), { nativeEvent: { contentOffset: { x: 0, y: 300 } } });
  expect(screen.queryByTestId("sheet-more-below")).toBeNull();
  const nested = screen.getByTestId("sheet-body");

  await rerender(sheet());
  await measure();
  expect(screen.getByTestId("sheet-body")).not.toBe(nested);
  expect(screen.getByTestId("sheet-more-below")).toBeOnTheScreen();
});

test("a tap on a button lands while the keyboard is up", async () => {
  await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Paste a link">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  expect(screen.getByTestId("sheet-body")).toHaveProp("keyboardShouldPersistTaps", "handled");
});

test("keeps Android navigation bar icons light while open so they stay visible over the dark sheet", async () => {
  const view = await renderSheet(
    <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
      <Text>Sheet body</Text>
    </BottomSheet>,
  );
  expect(mockNavBarStack).toEqual(["light"]);

  await view.rerender(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <BottomSheet visible={false} onClose={jest.fn()} kind="task" title="Filter">
        <Text>Sheet body</Text>
      </BottomSheet>
    </SafeAreaProvider>,
  );
  expect(mockNavBarStack).toEqual([]);
});

describe("closing animation", () => {
  let finishes: (() => void)[];

  beforeEach(() => {
    finishes = [];
    jest.spyOn(Animated, "timing").mockImplementation((value, config) => {
      let stopped = false;
      return {
        start: (done?: Animated.EndCallback) => {
          finishes.push(() => {
            if (stopped) return;
            (value as Animated.Value).setValue(config.toValue as number);
            done?.({ finished: true });
          });
        },
        stop: () => {
          stopped = true;
        },
        reset: () => undefined,
      } as unknown as Animated.CompositeAnimation;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  test("keeps rendering its last content and header while closing, even if the caller clears them", async () => {
    const view = await renderSheet(
      <BottomSheet visible onClose={jest.fn()} kind="task" title="Filter">
        <Text>Sheet body</Text>
      </BottomSheet>,
    );
    expect(screen.getByRole("header", { name: "Filter" })).toBeOnTheScreen();
    expect(screen.getByText("Sheet body")).toBeOnTheScreen();

    await view.rerender(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <BottomSheet visible={false} onClose={jest.fn()} kind="confirm" accessibilityLabel="Filter">
          {null}
        </BottomSheet>
      </SafeAreaProvider>,
    );

    // Mid-exit animation: the closing surface still shows its last content and header,
    // while assistive tech no longer reaches controls inside the dismissed sheet.
    expect(screen.getByText("Filter", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("Sheet body", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText("Filter")).toBeNull();
    expect(screen.queryByText("Sheet body")).toBeNull();

    await act(async () => finishes.at(-1)?.());

    expect(screen.queryByText("Filter", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText("Sheet body", { includeHiddenElements: true })).toBeNull();
  });

  test("reopening while closing swaps straight to the new content", async () => {
    const view = await renderSheet(
      <BottomSheet visible onClose={jest.fn()} kind="task" title="First title">
        <Text>First body</Text>
      </BottomSheet>,
    );

    await view.rerender(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <BottomSheet visible={false} onClose={jest.fn()} kind="task" title="First title">
          {null}
        </BottomSheet>
      </SafeAreaProvider>,
    );
    expect(screen.getByText("First body", { includeHiddenElements: true })).toBeTruthy();

    await view.rerender(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <BottomSheet visible onClose={jest.fn()} kind="task" title="Second title">
          <Text>Second body</Text>
        </BottomSheet>
      </SafeAreaProvider>,
    );

    expect(screen.getByRole("header", { name: "Second title" })).toBeOnTheScreen();
    expect(screen.getByText("Second body")).toBeOnTheScreen();
    expect(screen.queryByText("First body", { includeHiddenElements: true })).toBeNull();
  });
});
