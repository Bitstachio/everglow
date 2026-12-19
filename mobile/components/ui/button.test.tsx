import { fireEvent, render, screen } from "@testing-library/react-native";
import { Button } from "./button";

test("renders the title and forwards presses", async () => {
  const onPress = jest.fn();
  await render(<Button title="Continue" onPress={onPress} />);
  fireEvent.press(screen.getByRole("button", { name: "Continue" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("shows a busy spinner and blocks presses while loading", async () => {
  const onPress = jest.fn();
  await render(<Button title="Save" isLoading onPress={onPress} />);
  expect(screen.queryByText("Save")).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.press(screen.getByRole("button", { name: "Save" }));
  expect(onPress).not.toHaveBeenCalled();
});

test("honors the disabled prop", async () => {
  const onPress = jest.fn();
  await render(<Button title="Join" disabled onPress={onPress} />);
  expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
  fireEvent.press(screen.getByRole("button", { name: "Join" }));
  expect(onPress).not.toHaveBeenCalled();
});

test("a destructive leader carries a warning icon and names the action", async () => {
  await render(<Button title="Cut and remove 148" variant="danger" forward />);
  expect(screen.getByRole("button", { name: "Cut and remove 148" })).toBeOnTheScreen();
  expect(screen.getByTestId("phosphor-Warning")).toBeOnTheScreen();
});

test("the forward mark is decorative and stays with the label", async () => {
  await render(<Button title="Create the event" forward />);
  expect(screen.queryByText("▸")).not.toBeOnTheScreen();
  const mark = screen.getByText("▸", { includeHiddenElements: true });
  expect(mark).toHaveProp("importantForAccessibility", "no");
  expect(screen.getByRole("button", { name: "Create the event" })).toHaveProp(
    "className",
    expect.stringContaining("justify-center"),
  );
});

test("a button that acts in place draws no mark", async () => {
  await render(<Button title="Cancel" variant="secondary" />);
  expect(screen.queryByText("▸", { includeHiddenElements: true })).not.toBeOnTheScreen();
});

test("a text button that goes somewhere keeps the mark next to its label, out of its name", async () => {
  await render(<Button title="What this means" variant="ghost" forward />);
  expect(screen.getByRole("button", { name: "What this means" })).toBeOnTheScreen();
  expect(screen.getByText("▸", { includeHiddenElements: true })).toHaveProp("importantForAccessibility", "no");
});

test("danger keeps the warning with the centered label", async () => {
  await render(<Button title="Cut and remove 148" variant="danger" forward />);
  expect(screen.getByTestId("phosphor-Warning")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Cut and remove 148" })).toHaveProp(
    "className",
    expect.stringContaining("justify-center"),
  );
});

test("on paper, the leader and an outlined button are printed in ink", async () => {
  await render(
    <>
      <Button title="Join" tone="paper" />
      <Button title="Back to your events" variant="secondary" tone="paper" forward />
    </>,
  );
  expect(screen.getByText("Join")).toHaveProp("className", expect.stringContaining("text-paper"));
  expect(screen.getByText("Back to your events")).toHaveProp("className", expect.stringContaining("text-paper-ink"));
  expect(screen.getByText("▸", { includeHiddenElements: true })).toHaveProp(
    "className",
    expect.stringContaining("text-paper-ink"),
  );
  expect(screen.getByRole("button", { name: "Join" })).toHaveProp("className", expect.stringContaining("bg-paper-ink"));
});

test("on the ground, a secondary label stays white", async () => {
  await render(<Button title="Cancel" variant="secondary" />);
  expect(screen.getByText("Cancel")).toHaveProp("className", expect.stringContaining("text-text"));
  expect(screen.getByText("Cancel")).not.toHaveProp("className", expect.stringContaining("paper"));
});
