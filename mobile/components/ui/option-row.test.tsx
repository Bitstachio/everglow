import { fireEvent, render, screen } from "@testing-library/react-native";
import { OptionRow } from "./option-row";

test("is a radio that names the choice and what it does", async () => {
  const onPress = jest.fn();
  await render(<OptionRow title="Keep them" description="They stay on the roll." selected onPress={onPress} />);
  const row = screen.getByRole("radio", { name: "Keep them. They stay on the roll." });
  expect(row).toBeChecked();
  fireEvent.press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("multiple turns the row into a checkbox with body type under the sheet title", async () => {
  const onPress = jest.fn();
  await render(<OptionRow multiple title="Grace Hopper" meta="(12)" selected={false} onPress={onPress} />);
  const row = screen.getByRole("checkbox", { name: "Grace Hopper (12)" });
  expect(row).not.toBeChecked();
  expect(screen.getByText("Grace Hopper", { exact: false })).toHaveProp(
    "className",
    expect.stringContaining("text-body"),
  );
  expect(screen.getByText("(12)")).toHaveProp("className", expect.stringContaining("text-text-2"));
  fireEvent.press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("dims while a finger is on it", async () => {
  await render(<OptionRow title="Keep them" selected={false} onPress={jest.fn()} />);
  expect(screen.getByRole("radio", { name: "Keep them" })).toHaveProp("className", expect.stringContaining("active:"));
});

test("dims and announces disabled when disabled", async () => {
  const onPress = jest.fn();
  await render(<OptionRow title="Keep them" selected={false} disabled onPress={onPress} />);
  const row = screen.getByRole("radio", { name: "Keep them" });
  expect(row).toBeDisabled();
  expect(row).toHaveProp("accessibilityState", { checked: false, disabled: true });
  expect(row).toHaveProp("className", expect.stringContaining("opacity-50"));
  fireEvent.press(row);
  expect(onPress).not.toHaveBeenCalled();
});

test("the mark grows its place with the text, so it stays on the title's first line", async () => {
  await render(<OptionRow title="Leave them" description="They stay." selected={false} onPress={jest.fn()} />);
  const line = screen.getByText("\u200b", { includeHiddenElements: true });
  // No fixed height or switched-off scaling: the phone's text size reaches it like the title.
  expect(line).not.toHaveProp("allowFontScaling", false);
  expect(screen.queryByText("\u200b")).not.toBeOnTheScreen();
});
