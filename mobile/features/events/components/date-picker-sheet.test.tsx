import { renderWithI18n } from "@/testing/render";
import { fireEvent, screen, within } from "@testing-library/react-native";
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

const renderSheet = async ({ setsOnTap = false } = {}) => {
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
