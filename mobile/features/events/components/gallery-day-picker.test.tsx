import { fireEvent, render, screen } from "@testing-library/react-native";
import { GalleryDayPicker } from "./gallery-day-picker";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

// The gallery took photos from Mon 30 Nov through Thu 3 Dec 2026.
const days = { first: new Date(2026, 10, 30), last: new Date(2026, 11, 3) };

test("only the days photos could be added on can be picked", async () => {
  await render(<GalleryDayPicker days={days} selected={null} onSet={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Mon, 30 Nov" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Thu, 3 Dec" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Sun, 29 Nov, can’t be picked" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Fri, 4 Dec, can’t be picked" })).toBeDisabled();
});

test("opens on the last upload day and spans only the months the gallery ran", async () => {
  await render(<GalleryDayPicker days={days} selected={null} onSet={jest.fn()} />);
  expect(screen.getByText("December 2026")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Previous month" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Show Thu, 3 Dec" })).toBeOnTheScreen();
});

test("opens on the day already in the filter and sets the day tapped", async () => {
  const onSet = jest.fn();
  await render(<GalleryDayPicker days={days} selected="2026-12-01" onSet={onSet} />);
  expect(screen.getByRole("button", { name: "Show Tue, 1 Dec" })).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Mon, 30 Nov" }));
  await fireEvent.press(screen.getByRole("button", { name: "Show Mon, 30 Nov" }));
  expect(onSet).toHaveBeenCalledWith("2026-11-30");
});

test("ignores a filter day outside the gallery's days", async () => {
  await render(<GalleryDayPicker days={days} selected="2026-10-01" onSet={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Show Thu, 3 Dec" })).toBeOnTheScreen();
});
