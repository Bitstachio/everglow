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

test("with a large text size the name shrinks to fit, and the box grows", async () => {
  await render(<DurationOption days={14} name="Two weeks" label="days" accessibilityLabel="Two weeks, 14 days" />);
  expect(screen.getByText("Two weeks")).toHaveProp("adjustsFontSizeToFit", true);
  expect(screen.getByRole("radio")).toHaveProp("className", expect.stringContaining("min-h-28"));
});

test("dims while a finger is on it", async () => {
  await render(<DurationOption days={7} label="days" accessibilityLabel="7 days" onPress={jest.fn()} />);
  expect(screen.getByRole("radio", { name: "7 days" })).toHaveProp("className", expect.stringContaining("active:"));
});
