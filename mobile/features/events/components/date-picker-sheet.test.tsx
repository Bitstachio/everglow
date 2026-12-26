import { renderWithI18n } from "@/testing/render";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DatePickerSheet } from "./date-picker-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 360, height: 640 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 1, 9, 41), advanceTimers: true });
});

afterEach(() => {
  jest.useRealTimers();
});

const renderSheet = async ({
  setsOnTap = false,
  error,
  noteFor,
}: { setsOnTap?: boolean; error?: string; noteFor?: (day: Date) => ReactNode } = {}) => {
  const onSet = jest.fn();
  await renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <DatePickerSheet
        visible
        onClose={jest.fn()}
        edge="When it starts"
        day={new Date(2026, 10, 7)}
        latest={new Date(2027, 0, 31)}
        setLabel={setsOnTap ? undefined : (name) => `Set ${name}`}
        onSet={onSet}
        error={error}
        noteFor={noteFor}
      />
    </SafeAreaProvider>,
  );
  return { onSet };
};

test("hands over the tapped day only when it is set", async () => {
  const { onSet } = await renderSheet();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  expect(onSet).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole("button", { name: "Set Tue, 10 Nov" }));
  expect(onSet).toHaveBeenCalledWith(new Date(2026, 10, 10));
});

test("the button is outside the part that scrolls, so it is always in view", async () => {
  await renderSheet();

  const body = within(screen.getByTestId("sheet-body"));
  expect(body.getByRole("button", { name: "Tue, 10 Nov" })).toBeOnTheScreen();
  expect(body.queryByRole("button", { name: /^Set/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Set Sat, 7 Nov" })).toBeOnTheScreen();
});

test("says why a day couldn't be set next to the button, outside the part that scrolls", async () => {
  await renderSheet({ error: "Didn’t save. Try again." });

  expect(screen.getByRole("alert")).toHaveTextContent("Didn’t save. Try again.");
  expect(within(screen.getByTestId("sheet-body")).queryByRole("alert")).toBeNull();
});

describe("the days stay in place", () => {
  const WARNING = 46;
  const isToday = (day: Date) => day.getDate() === 1 && day.getMonth() === 10;
  /** Lays the sheet out as a phone would: the surface, 400 points of the body, and its content. */
  const layOut = async (content: number) => {
    // Called directly: fireEvent skips a view that takes drags.
    await act(async () =>
      screen.getByTestId("sheet-surface").props.onLayout({ nativeEvent: { layout: { height: 555 } } }),
    );
    await fireEvent(screen.getByTestId("sheet-body"), "layout", { nativeEvent: { layout: { height: 400 } } });
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, content);
  };
  const open = async (content: number) => {
    await renderSheet({ noteFor: (day) => <Text>{isToday(day) ? "It opens right away." : "Photos kept"}</Text> });
    await layOut(content);
  };
  const tap = (day: string) => fireEvent.press(screen.getByRole("button", { name: day }));
  const surface = () => screen.getByTestId("sheet-surface");
  const note = () => screen.getByTestId("date-picker-note");

  test("the sheet keeps its height for today, tomorrow and back, and today's line takes the empty week", async () => {
    await open(400);
    expect(surface()).not.toHaveStyle({ height: 555 });

    await tap("Sun, 1 Nov");
    expect(screen.getByText("It opens right away.")).toBeOnTheScreen();
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, 400 + WARNING);
    expect(surface()).toHaveStyle({ height: 555 });
    expect(note()).toHaveStyle({ marginTop: -50 });
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, 400 + WARNING - 50);
    expect(note()).toHaveStyle({ marginTop: -50 });

    await tap("Mon, 2 Nov");
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, 400 - 50);
    expect(surface()).toHaveStyle({ height: 555 });
    expect(note()).toHaveStyle({ marginTop: 0 });

    await tap("Sun, 1 Nov");
    expect(surface()).toHaveStyle({ height: 555 });
  });

  test("a month that needs six weeks gets them, at the same height", async () => {
    await open(400);
    await tap("Sun, 1 Nov");
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, 400 + WARNING);

    await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
    // January 2027 starts on a Friday.
    expect(screen.getByText("January 2027")).toBeOnTheScreen();
    expect(note()).toHaveStyle({ marginTop: 0 });
    expect(surface()).toHaveStyle({ height: 555 });
  });

  test("scrolled down, a shorter note doesn't pull the days back", async () => {
    await open(430);
    await fireEvent.scroll(screen.getByTestId("sheet-body"), { nativeEvent: { contentOffset: { x: 0, y: 30 } } });
    await tap("Mon, 2 Nov");
    expect(screen.getByTestId("sheet-body").props.contentContainerStyle).toEqual(
      expect.objectContaining({ minHeight: 430 }),
    );
  });
});

test("without a button, the first tap on a day lights it and hands it over, and a second tap does nothing", async () => {
  const { onSet } = await renderSheet({ setsOnTap: true });
  expect(screen.queryByTestId("date-picker-set")).toBeNull();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  await fireEvent.press(screen.getByRole("button", { name: "Wed, 11 Nov" }));

  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  expect(onSet).toHaveBeenCalledTimes(1);
  expect(onSet).toHaveBeenCalledWith(new Date(2026, 10, 10));
});
