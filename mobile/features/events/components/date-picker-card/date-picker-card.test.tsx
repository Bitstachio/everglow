import { renderWithI18n } from "@/testing/render";
import { formatDate } from "@/lib/format-date";
import { fireEvent, screen } from "@testing-library/react-native";
import { galleryWindow } from "../../lib/new-event";
import { DatePickerCard } from "./date-picker-card";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));
// Every day prints its own name when it renders, so the names printed say which days did.
jest.mock("@/lib/format-date", () => {
  const actual = jest.requireActual<typeof import("@/lib/format-date")>("@/lib/format-date");
  return { ...actual, formatDate: jest.fn(actual.formatDate) };
});

const PAGE = 350;
const SUNDAY_1_NOVEMBER = new Date(2026, 10, 1, 9, 41);

beforeEach(() => {
  jest.useFakeTimers({ now: SUNDAY_1_NOVEMBER, advanceTimers: true });
});

afterEach(() => {
  jest.useRealTimers();
});

const renderDialog = async ({
  day = new Date(2026, 10, 7),
  latest = new Date(2027, 0, 31),
  days = null as number | null,
  setsOnTap = false,
} = {}) => {
  const onSet = jest.fn();
  await renderWithI18n(
    <DatePickerCard
      edge="When it starts"
      day={day}
      latest={latest}
      windowFor={days === null ? undefined : (picked) => galleryWindow(picked, days)}
      setLabel={setsOnTap ? undefined : (name) => `Set ${name}`}
      onSet={onSet}
    />,
  );
  const strip = screen.getByTestId("date-picker-months");
  await fireEvent(strip, "layout", { nativeEvent: { layout: { width: PAGE, height: 300 } } });
  return { strip, onSet };
};

const scrollTo = (strip: ReturnType<typeof screen.getByTestId>, x: number) =>
  fireEvent.scroll(strip, { nativeEvent: { contentOffset: { x, y: 0 } } });

/** A finger drags the strip to `x`. */
const dragTo = async (strip: ReturnType<typeof screen.getByTestId>, x: number) => {
  await fireEvent(strip, "scrollBeginDrag");
  await scrollTo(strip, x);
};

const dayNamed = (name: string) => screen.queryByRole("button", { name, includeHiddenElements: true });

test("shows the chosen month's name over its days", async () => {
  await renderDialog({ day: new Date(2026, 11, 5) });

  expect(screen.getByText("December 2026")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Previous month" })).toBeEnabled();
});

test("turns to the next month once a swipe is past halfway, and not before", async () => {
  const { strip } = await renderDialog();

  // A third of the way, the next month shows at the edge but the slip stays on this one.
  await dragTo(strip, PAGE / 3);
  expect(screen.getByText("November 2026")).toBeOnTheScreen();

  await dragTo(strip, PAGE * 0.6);
  expect(screen.getByText("December 2026")).toBeOnTheScreen();

  await dragTo(strip, 0);
  expect(screen.getByText("November 2026")).toBeOnTheScreen();
});

test("a swipe that turns the month leaves the strip where the finger has it", async () => {
  const { strip } = await renderDialog();
  const opensAt = strip.props.contentOffset;

  await dragTo(strip, PAGE * 0.6);

  // A changed offset would move the strip to the new month at once, under the finger.
  expect(screen.getByTestId("date-picker-months").props.contentOffset).toEqual(opensAt);
});

test("opens on the chosen month without passing through the first", async () => {
  const { strip } = await renderDialog({ day: new Date(2026, 11, 5) });

  // The strip being put in place reports where it is on the way; that isn't a turn.
  await scrollTo(strip, 0);
  expect(screen.getByText("December 2026")).toBeOnTheScreen();
  await scrollTo(strip, PAGE);
  expect(screen.getByText("December 2026")).toBeOnTheScreen();
});

test("an arrow names its month at once, and two quick taps go two months on", async () => {
  await renderDialog();

  await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByText("December 2026")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByText("January 2027")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
});

test("can't step before the first month or past the last", async () => {
  await renderDialog();

  expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Next month" })).toBeEnabled();
});

test("gives every month six weeks, so the slip keeps its height", async () => {
  // Opened on December, so all three months are drawn. November fills five weeks; January needs six.
  await renderDialog({ day: new Date(2026, 11, 5) });

  // 42 cells a month: of the 126, 92 are days and the rest blank, before the 1st or after the last.
  expect(screen.getAllByTestId("date-picker-blank", { includeHiddenElements: true })).toHaveLength(126 - 92);
});

test("draws the months next to the one on show, and the rest as they come near", async () => {
  const { strip } = await renderDialog({ latest: new Date(2027, 10, 1) });

  expect(dayNamed("Tue, 15 Dec")).toBeOnTheScreen();
  expect(dayNamed("Fri, 15 Jan 2027")).toBeNull();

  await dragTo(strip, PAGE);
  expect(dayNamed("Fri, 15 Jan 2027")).toBeOnTheScreen();
  expect(dayNamed("Mon, 15 Feb 2027")).toBeNull();
});

test("draws the months a screen reader scrolls to, which is no drag", async () => {
  const { strip } = await renderDialog({ latest: new Date(2027, 10, 1) });

  await scrollTo(strip, PAGE);
  expect(dayNamed("Fri, 15 Jan 2027")).toBeOnTheScreen();
});

test("a tap redraws only the days whose look changes", async () => {
  await renderDialog({ latest: new Date(2027, 10, 1), days: 3 });
  jest.mocked(formatDate).mockClear();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));

  const redrawn = new Set(jest.mocked(formatDate).mock.calls.map(([date]) => new Date(date).getDate()));
  // The 7th to the 9th were chosen and shaded; now the 10th to the 12th are.
  expect([...redrawn].sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12]);
});

test("hands over the tapped day only when it is set", async () => {
  const { onSet } = await renderDialog();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  expect(onSet).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole("button", { name: "Set Tue, 10 Nov" }));
  expect(onSet).toHaveBeenCalledWith(new Date(2026, 10, 10));
});

test("without a button, the first tap on a day lights it and hands it over, and a second tap does nothing", async () => {
  const { onSet } = await renderDialog({ setsOnTap: true });
  expect(screen.queryByTestId("date-picker-set")).toBeNull();

  await fireEvent.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  await fireEvent.press(screen.getByRole("button", { name: "Wed, 11 Nov" }));

  expect(screen.getByRole("button", { name: "Tue, 10 Nov" })).toBeSelected();
  expect(onSet).toHaveBeenCalledTimes(1);
  expect(onSet).toHaveBeenCalledWith(new Date(2026, 10, 10));
});

test("matches the sheet body's horizontal margin so days align under the weekday headers", async () => {
  const { strip } = await renderDialog();

  expect(strip).toHaveProp("className", expect.stringMatching(/(^|\s)-mx-4(\s|$)/));

  const monthGrid = screen.getAllByTestId("date-picker-blank", { includeHiddenElements: true })[0].parent;
  expect(monthGrid).toHaveProp("className", expect.stringMatching(/(^|\s)px-4(\s|$)/));
});
