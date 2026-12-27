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
  windowHeight = 640,
}: { setsOnTap?: boolean; error?: string; noteFor?: (day: Date) => ReactNode; windowHeight?: number } = {}) => {
  const onSet = jest.fn();
  const onClose = jest.fn();
  const sheet = (visible: boolean, isSetting = false) => (
    <SafeAreaProvider initialMetrics={{ ...initialMetrics, frame: { ...initialMetrics.frame, height: windowHeight } }}>
      <DatePickerSheet
        visible={visible}
        onClose={onClose}
        edge="When it starts"
        day={new Date(2026, 10, 7)}
        latest={new Date(2027, 0, 31)}
        setLabel={setsOnTap ? undefined : (name) => `Set ${name}`}
        onSet={onSet}
        isSetting={isSetting}
        error={error}
        noteFor={noteFor}
      />
    </SafeAreaProvider>
  );
  const view = await renderWithI18n(sheet(true));
  return {
    onSet,
    onClose,
    show: (visible: boolean) => view.rerender(sheet(visible)),
    save: () => view.rerender(sheet(true, true)),
  };
};

test("hands over the tapped day only when it is set", async () => {
  const { onSet } = await renderSheet();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  expect(onSet).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole("button", { name: "Set Tue, 10 Nov" }));
  expect(onSet).toHaveBeenCalledWith(new Date(2026, 10, 10));
});

test("while a move is saving, the day, the month and the sheet stay as they are", async () => {
  const { onClose, save } = await renderSheet();
  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  await save();

  await fireEvent.press(screen.getByRole("button", { name: "Fri, 20 Nov" }));
  expect(screen.getByRole("button", { name: "Set Tue, 10 Nov" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();

  await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByText("November 2026")).toBeOnTheScreen();
  expect(screen.getByTestId("date-picker-months")).toHaveProp("scrollEnabled", false);

  for (const dismiss of screen.getAllByRole("button", { name: "Dismiss" })) await fireEvent.press(dismiss);
  expect(onClose).not.toHaveBeenCalled();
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
    const view = await renderSheet({
      noteFor: (day) => <Text>{isToday(day) ? "It opens right away." : "Photos kept"}</Text>,
    });
    await layOut(content);
    return view;
  };
  const tap = (day: string) => fireEvent.press(screen.getByRole("button", { name: day }));
  const surface = () => screen.getByTestId("sheet-surface");
  const note = () => screen.getByTestId("date-picker-note");

  test("the sheet keeps its height for today, tomorrow and back, and today's line takes the empty week", async () => {
    await open(400);
    expect(surface()).not.toHaveStyle({ height: 555 });

    await tap("Sun, 1 Nov");
    expect(screen.getByText("It opens right away.")).toBeOnTheScreen();
    // Before the longer note is laid out: a frame later the days would have jumped.
    expect(surface()).toHaveStyle({ height: 555 });
    await fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, 400 + WARNING);
    expect(surface()).toHaveStyle({ height: 555 });
    expect(note()).toHaveStyle({ marginTop: -50 });
    // Its top lies over the week above the empty one: a day there is seen whole, and can be tapped to its end.
    expect(note()).toHaveProp("pointerEvents", "box-none");
    expect(note()).not.toHaveProp("className", expect.stringContaining("bg-"));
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

  test("the sheet forgets the height once it has closed", async () => {
    const view = await open(400);
    await tap("Mon, 2 Nov");
    expect(surface()).toHaveStyle({ height: 555 });

    await view.show(false);
    await act(async () => jest.runOnlyPendingTimers());
    await view.show(true);
    expect(surface()).not.toHaveStyle({ height: 555 });
  });

  test("a pull past either end leaves the content as long as it is", async () => {
    await open(430);
    await tap("Mon, 2 Nov");
    const minHeightAt = async (y: number) => {
      await fireEvent.scroll(screen.getByTestId("sheet-body"), { nativeEvent: { contentOffset: { x: 0, y } } });
      return screen.getByTestId("sheet-body").props.contentContainerStyle.minHeight;
    };
    for (const past of [60, 90, 120]) expect(await minHeightAt(past)).toBe(430);
    expect(await minHeightAt(-20)).toBe(0);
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

describe("the sheet opens at the same height, whatever is measured first", () => {
  type Part = "surface" | "body" | "content";
  const ORDERS: Part[][] = [
    ["surface", "body", "content"],
    ["surface", "content", "body"],
    ["body", "surface", "content"],
    ["body", "content", "surface"],
    ["content", "surface", "body"],
    ["content", "body", "surface"],
  ];
  /** What the title and the button take, and how tall the sheet is with all of its content in view. */
  const AROUND = 160;
  const WHOLE = 554;

  type Style = { height?: number; minHeight?: number; marginTop?: number };
  const styleOf = ({ props }: { props: { style?: unknown } }) =>
    Object.assign({}, ...[props.style].flat(Infinity)) as Style;
  const measure = {
    // Called directly: fireEvent skips a view that takes drags.
    surface: (height: number) =>
      act(async () => screen.getByTestId("sheet-surface").props.onLayout({ nativeEvent: { layout: { height } } })),
    body: (height: number) =>
      fireEvent(screen.getByTestId("sheet-body"), "layout", { nativeEvent: { layout: { height } } }),
    content: (height: number) => fireEvent(screen.getByTestId("sheet-body"), "contentSizeChange", 328, height),
  };

  /** What the sheet may take 90% of: the modal, or the least the sheet asks for when the modal is lower. */
  const roomIn = (modal: number) =>
    Math.max(modal, styleOf(screen.getByTestId("sheet-surface").parent!.parent!).minHeight ?? 0);

  /** Lays the sheet out as a phone does until nothing changes, in a modal of these heights in turn. Every height it had. */
  const settle = async (modals: number[], order: Part[]) => {
    const heights: number[] = [];
    let last: Partial<Record<Part, number>> = {};
    for (let pass = 0; pass < 8; pass++) {
      const max = Math.round(roomIn(modals[Math.min(pass, modals.length - 1)]!) * 0.9);
      const content = WHOLE - AROUND + (styleOf(screen.getByTestId("date-picker-note")).marginTop ?? 0);
      const surface = styleOf(screen.getByTestId("sheet-surface")).height ?? Math.min(max, content + AROUND);
      const now = { surface, body: surface - AROUND, content };
      const changed = order.filter((part) => now[part] !== last[part]);
      if (changed.length === 0) return heights;
      for (const part of changed) await measure[part](now[part]);
      heights.push(surface);
      last = now;
    }
    throw new Error(`The sheet never comes to rest: ${heights.join(", ")}`);
  };
  const LOW = 592;
  const HIGHER = 640;
  const open = (windowHeight: number) => renderSheet({ noteFor: () => <Text>Photos kept</Text>, windowHeight });

  test.each(ORDERS)("on a small screen it stays as tall as it may be: %s, %s, %s", async (...order) => {
    await open(LOW);
    expect(new Set(await settle([LOW], order))).toEqual(new Set([533]));
    expect(styleOf(screen.getByTestId("date-picker-note")).marginTop).toBe(-50);
  });

  test.each(ORDERS)("with room for everything, the note stays in its place: %s, %s, %s", async (...order) => {
    await open(HIGHER);
    expect(await settle([HIGHER], order)).toEqual([WHOLE]);
    expect(styleOf(screen.getByTestId("date-picker-note")).marginTop).toBe(0);
  });

  // Android: the first layout of a modal leaves out the system bars, 48 points here.
  test.each(ORDERS)("in a modal that is first lower than the window: %s, %s, %s", async (...order) => {
    await open(HIGHER);
    expect(await settle([LOW, HIGHER], order)).toEqual([WHOLE]);
    expect(styleOf(screen.getByTestId("date-picker-note")).marginTop).toBe(0);
  });

  test.each(ORDERS)("the same when it is opened again: %s, %s, %s", async (...order) => {
    const { show } = await open(LOW);
    await settle([LOW], order);
    const { onLayout } = screen.getByTestId("sheet-surface").props;

    await show(false);
    await act(async () => jest.runOnlyPendingTimers());
    // iOS measures the emptied sheet once more before it is gone.
    await act(async () => onLayout({ nativeEvent: { layout: { height: AROUND } } }));
    await show(true);

    expect(new Set(await settle([LOW], order))).toEqual(new Set([533]));
    expect(styleOf(screen.getByTestId("date-picker-note")).marginTop).toBe(-50);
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
