import { MaxTextScale } from "@/constants/text-scale";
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

test("shows only the number and its unit, and grows with the text", async () => {
  await render(<DurationOption days={3} label="days" accessibilityLabel="3 days, until Fri, 15 Jan" />);
  const box = screen.getByRole("radio", { name: "3 days, until Fri, 15 Jan" });
  expect(box).not.toBeChecked();
  expect(box).toHaveTextContent("3days");
  expect(box).toHaveProp("className", expect.not.stringMatching(/(^|\s)h-/));
});

test("with the largest text every number stops at the size at which two figures fit", async () => {
  await render(<DurationOption days={14} label="days" accessibilityLabel="14 days" />);
  expect(screen.getByText("14")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  expect(screen.getByText("days")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.titleRow);
});

test("dims while a finger is on it", async () => {
  await render(<DurationOption days={7} label="days" accessibilityLabel="7 days" onPress={jest.fn()} />);
  expect(screen.getByRole("radio", { name: "7 days" })).toHaveProp("className", expect.stringContaining("active:"));
});
