import { render, screen, userEvent } from "@testing-library/react-native";
import { IconButton } from "./icon-button";
import { Text } from "react-native";

test("forwards presses with the accessibility label", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("honors disabled", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" disabled onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).not.toHaveBeenCalled();
});

test("accepts the paper tone used on the envelope", async () => {
  const onPress = jest.fn();
  await render(
    <IconButton accessibilityLabel="Close" tone="paper" onPress={onPress}>
      <Text>×</Text>
    </IconButton>,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Close" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
