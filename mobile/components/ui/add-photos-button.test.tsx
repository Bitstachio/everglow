import { fireEvent, render, screen } from "@testing-library/react-native";
import { AddPhotosButton } from "./add-photos-button";

test("is a button that adds photos, with its label", async () => {
  const onPress = jest.fn();
  await render(<AddPhotosButton accessibilityLabel="Add photos" label="Add photos" onPress={onPress} />);
  await fireEvent.press(screen.getByRole("button", { name: "Add photos" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("can be locked until the roll opens", async () => {
  await render(<AddPhotosButton accessibilityLabel="Add photos" disabled />);
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled();
});

test("shows a lock while adding photos is closed", async () => {
  const onPress = jest.fn();
  await render(<AddPhotosButton accessibilityLabel="Adding photos opens Sat 19:00" locked onPress={onPress} />);
  const shutter = screen.getByRole("button", { name: "Adding photos opens Sat 19:00" });
  expect(shutter).toBeDisabled();
  expect(screen.getByTestId("phosphor-LockSimple")).toBeTruthy();
  await fireEvent.press(shutter);
  expect(onPress).not.toHaveBeenCalled();
});

test("carries a word in place of the plus when adding is stopped, and still presses", async () => {
  const onPress = jest.fn();
  await render(<AddPhotosButton accessibilityLabel="Event full. Free up space" word="Full" onPress={onPress} />);
  expect(screen.getByText("Full")).toBeOnTheScreen();
  expect(screen.queryByTestId("phosphor-Plus")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Event full. Free up space" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test.each([
  ["Full", 1],
  ["On hold", 2],
])("allows one line per word and shrinks %s to fit inside the circular disc", async (word, lines) => {
  await render(<AddPhotosButton accessibilityLabel={`Event ${word}`} word={word} onPress={jest.fn()} />);
  const statusWord = screen.getByText(word);
  expect(statusWord).toHaveProp("numberOfLines", lines);
  expect(statusWord).toHaveProp("adjustsFontSizeToFit", true);
  expect(statusWord).toHaveProp("className", expect.stringMatching(/(^| )text-center( |$)/));
});
