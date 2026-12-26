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

test("scales and wraps a status word to fit inside the circular disc at larger text sizes", async () => {
  await render(<AddPhotosButton accessibilityLabel="Event on hold" word="On hold" onPress={jest.fn()} />);
  const statusWord = screen.getByText("On hold");
  expect(statusWord).toHaveProp("numberOfLines", 2);
  expect(statusWord).toHaveProp("adjustsFontSizeToFit", true);
  expect(statusWord).toHaveProp("minimumFontScale", 0.7);
  expect(statusWord).toHaveProp("className", expect.stringMatching(/(^| )text-center( |$)/));
});
