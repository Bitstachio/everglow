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

test("keeps its size while loading: the idle button's size stays after the label is replaced", async () => {
  const view = await render(<Button title="Unblock" variant="ghost" fullWidth={false} />);
  await fireEvent(screen.getByRole("button", { name: "Unblock" }), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 77, height: 44 } },
  });
  await view.rerender(<Button title="Unblock" variant="ghost" fullWidth={false} isLoading />);
  expect(screen.queryByText("Unblock")).not.toBeOnTheScreen();
  expect(screen.getByLabelText("Loading")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Unblock" })).toHaveStyle({ minWidth: 77, minHeight: 44 });
});

test("puts the label back when loading ends", async () => {
  const view = await render(<Button title="Sign in" variant="secondary" isLoading />);
  expect(screen.queryByText("Sign in")).not.toBeOnTheScreen();
  expect(screen.getByLabelText("Loading")).toBeOnTheScreen();
  await view.rerender(<Button title="Sign in" variant="secondary" />);
  expect(screen.getByText("Sign in")).toBeOnTheScreen();
  expect(screen.queryByLabelText("Loading")).not.toBeOnTheScreen();
});

test("a long name takes a second line and the button grows with it", async () => {
  await render(<Button title="Delete Alexandra and Christopher’s wedding weekend" variant="danger" />);
  expect(screen.getByText(/^Delete/)).toHaveProp("numberOfLines", 2);
  expect(screen.getByText(/^Delete/)).toHaveProp("className", expect.stringMatching(/(^| )shrink( |$)/));
  expect(screen.getByRole("button")).toHaveProp("className", expect.stringContaining("min-h-14.5"));
  expect(screen.getByRole("button")).not.toHaveProp("className", expect.stringMatching(/(^| )h-/));
});

test("a text button reaches a finger's 44pt past its drawn edges", async () => {
  await render(<Button title="Reset" variant="ghost" />);
  expect(screen.getByRole("button")).toHaveProp("hitSlop", { top: 3, bottom: 3 });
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
