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
