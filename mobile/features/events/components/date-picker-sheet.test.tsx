import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen, within } from "@testing-library/react-native";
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
}: { setsOnTap?: boolean; error?: string; noteFor?: () => ReactNode } = {}) => {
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

describe("on a screen too small for the sheet", () => {
  // 400 points of the body are in view.
  const renderSmall = async (content: number) => {
    await renderSheet({ noteFor: () => <Text>It opens right away.</Text> });
    const body = screen.getByTestId("sheet-body");
    await fireEvent(body, "layout", { nativeEvent: { layout: { height: 400 } } });
    await fireEvent(body, "contentSizeChange", 328, content);
    return body;
  };
  const note = () => screen.getByTestId("date-picker-note");

  test("the notes take the place of an empty sixth week, and give it back when the month needs it", async () => {
    const body = await renderSmall(500);
    // November ends in its fifth week.
    expect(note()).toHaveStyle({ marginTop: -44 });
    await fireEvent(body, "contentSizeChange", 328, 456);
    expect(note()).toHaveStyle({ marginTop: -44 });

    await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
    // January 2027 starts on a Friday and needs all six.
    expect(screen.getByText("January 2027")).toBeOnTheScreen();
    expect(note()).toHaveStyle({ marginTop: 0 });
  });

  test("the empty week stays when the sheet would get lower without it", async () => {
    await renderSmall(440);
    expect(note()).toHaveStyle({ marginTop: 0 });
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
