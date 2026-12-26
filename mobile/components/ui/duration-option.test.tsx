import { fireEvent, render, screen } from "@testing-library/react-native";
import { DurationOption } from "./duration-option";

test("is a radio choice of gallery length", async () => {
  const onPress = jest.fn();
  await render(<DurationOption days={7} label="days" selected accessibilityLabel="7 days" onPress={onPress} />);
  const box = screen.getByRole("radio", { name: "7 days" });
  expect(box).toBeChecked();
  fireEvent.press(box);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("prints the film's name above the number", async () => {
  await render(<DurationOption days={3} name="Weekend" label="days" accessibilityLabel="Weekend, 3 days" />);
  expect(screen.getByText("Weekend")).toBeOnTheScreen();
  expect(screen.getByText("3")).toBeOnTheScreen();
  expect(screen.getByRole("radio", { name: "Weekend, 3 days" })).not.toBeChecked();
});

test("dims while a finger is on it", async () => {
  await render(<DurationOption days={7} label="days" accessibilityLabel="7 days" onPress={jest.fn()} />);
  expect(screen.getByRole("radio", { name: "7 days" })).toHaveProp("className", expect.stringContaining("active:"));
});

test("wraps a long film name and grows vertically instead of clipping", async () => {
  await render(<DurationOption days={14} name="Two weeks" label="day roll" accessibilityLabel="Two weeks, 14 days" />);
  const box = screen.getByRole("radio", { name: "Two weeks, 14 days" });
  expect(box).toHaveProp("className", expect.stringContaining("min-h-28"));
  expect(box).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
  expect(box).toHaveProp("className", expect.stringMatching(/(^| )gap-2( |$)/));
  expect(screen.getByText("Two weeks")).not.toHaveProp("numberOfLines", 1);
});
